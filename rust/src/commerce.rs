//! Server-authoritative order validation. Pure Rust: no I/O or browser trust.
use crate::{in_windows, price_order, OrderLine, PricedLine};
use serde::{Deserialize, Serialize};
use serde_json::Value;
const MAX_SAFE: u64 = 9_007_199_254_740_991;

fn bounded(v: &Value, min: usize, max: usize) -> Result<String, &'static str> {
    let raw = v.as_str().unwrap_or("");
    let clean = raw
        .split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    if !(min..=max).contains(&clean.encode_utf16().count()) {
        return Err("Confira os dados informados.");
    }
    Ok(clean)
}
fn coord(v: &Value, limit: f64) -> Result<Option<f64>, &'static str> {
    if v.is_null() || v.as_str() == Some("") {
        return Ok(None);
    }
    let n = v
        .as_f64()
        .or_else(|| v.as_str()?.parse::<f64>().ok())
        .ok_or("Coordenadas GPS inválidas.")?;
    if !n.is_finite() || n.abs() > limit {
        return Err("Coordenadas GPS inválidas.");
    }
    Ok(Some((n * 1e6).round() / 1e6))
}
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Location {
    pub latitude: f64,
    pub longitude: f64,
}
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Fulfillment {
    Pickup,
    Table {
        table: String,
    },
    // The physical table is assigned by the authorized CPF comanda, never the browser.
    #[serde(rename = "table")]
    AccountTable,
    Delivery {
        city: String,
        neighborhood: String,
        street: String,
        number: String,
        complement: String,
        reference: String,
        location: Option<Location>,
    },
}
/// Explicit modes reflect the production contract. This does not grant access
/// or activate a feature; the runtime must authenticate and persist accordingly.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CheckoutMode {
    WhatsAppPreorder,
    Digital,
    CpfComanda,
}
#[derive(Debug, Clone, Copy)]
pub struct CheckoutPolicy {
    pub digital: bool,
    pub cpf_comanda: bool,
    pub delivery_account_required: bool,
    pub optional_account_links: bool,
}
impl CheckoutPolicy {
    pub fn mode(&self, raw: &Value) -> Result<CheckoutMode, &'static str> {
        match raw["type"].as_str() {
            Some("table") if self.cpf_comanda => Ok(CheckoutMode::CpfComanda),
            Some("table" | "pickup" | "delivery") if self.digital => Ok(CheckoutMode::Digital),
            Some("table" | "pickup" | "delivery") => Ok(CheckoutMode::WhatsAppPreorder),
            _ => Err("Escolha entrega, retirada ou consumo no local."),
        }
    }
    pub fn account_required(&self, mode: CheckoutMode, raw: &Value, link_account: bool) -> bool {
        mode == CheckoutMode::CpfComanda
            || (raw["type"] == "delivery" && (self.delivery_account_required || mode == CheckoutMode::Digital))
            || (link_account && self.optional_account_links)
    }
}
pub fn fulfillment_for_mode(raw: &Value, areas: &Value, mode: CheckoutMode) -> Result<Fulfillment, &'static str> {
    if mode == CheckoutMode::CpfComanda {
        if raw["type"] != "table" || !raw["table"].is_null() ||
            !raw["latitude"].is_null() || !raw["longitude"].is_null() {
            return Err("Comanda identificada pela conta, sem mesa informada pelo cliente.");
        }
        return Ok(Fulfillment::AccountTable);
    }
    fulfillment(raw, areas)
}
pub fn fulfillment(raw: &Value, areas: &Value) -> Result<Fulfillment, &'static str> {
    match raw["type"].as_str() {
        Some("pickup" | "table") => {
            if !raw["latitude"].is_null() || !raw["longitude"].is_null() {
                return Err("Localização GPS deve ser enviada apenas em entregas.");
            }
            if raw["type"] == "pickup" {
                Ok(Fulfillment::Pickup)
            } else {
                Ok(Fulfillment::Table {
                    table: bounded(&raw["table"], 1, 12)?,
                })
            }
        }
        Some("delivery") => {
            let city = raw["city"].as_str().ok_or("Cidade inválida.")?;
            let listed = areas["cities"]
                .get(city)
                .and_then(Value::as_array)
                .ok_or("Cidade não atendida.")?;
            let selected = bounded(&raw["neighborhood"], 1, 100)?;
            let neighborhood = if selected == "__other__" {
                bounded(&raw["otherNeighborhood"], 3, 80)?
            } else if listed.iter().any(|a| a["name"].as_str() == Some(&selected)) {
                selected
            } else {
                return Err("Selecione um bairro válido.");
            };
            let location = match (
                coord(&raw["latitude"], 90.)?,
                coord(&raw["longitude"], 180.)?,
            ) {
                (Some(latitude), Some(longitude)) => Some(Location {
                    latitude,
                    longitude,
                }),
                (None, None) => None,
                _ => return Err("Localização GPS incompleta."),
            };
            Ok(Fulfillment::Delivery {
                city: city.into(),
                neighborhood,
                street: bounded(&raw["street"], 3, 120)?,
                number: bounded(&raw["number"], 1, 20)?,
                complement: bounded(&raw["complement"], 0, 100)?,
                reference: bounded(&raw["reference"], 0, 140)?,
                location,
            })
        }
        _ => Err("Escolha entrega, retirada ou consumo no local."),
    }
}
pub fn delivery_fee(city: &str, neighborhood: &str, areas: &Value) -> Option<u64> {
    let listed = areas["cities"].get(city)?.as_array()?;
    let row = listed
        .iter()
        .find(|a| a["name"].as_str() == Some(neighborhood));
    let citywide = !neighborhood.is_empty()
        && areas["cityWideFeeCities"]
            .as_array()
            .is_some_and(|v| v.iter().any(|a| a.as_str() == Some(city)));
    if row.is_none() && !citywide {
        return None;
    }
    let override_fee = row.and_then(|a| a.get("feeCents")).filter(|v| !v.is_null());
    override_fee
        .unwrap_or(&areas["defaultFeeCents"][city])
        .as_u64()
        .filter(|v| *v <= 10000)
}
pub fn prepaid(f: &Fulfillment, areas: &Value) -> bool {
    match f {
        Fulfillment::Delivery { city, .. } => areas["prepaidPixCities"]
            .as_array()
            .is_some_and(|v| v.iter().any(|a| a.as_str() == Some(city))),
        _ => false,
    }
}
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Payment {
    pub method: String,
    pub label: &'static str,
    pub change_for_cents: Option<u64>,
    pub change_cents: Option<u64>,
    pub status: &'static str,
    pub provider: &'static str,
}
pub fn payment(raw: &Value, due: u64, total_known: bool) -> Result<Payment, &'static str> {
    let method = raw["method"]
        .as_str()
        .ok_or("Escolha a forma de pagamento.")?;
    let label = match method {
        "cash" => "Dinheiro",
        "credit" => "Cartão de crédito",
        "debit" => "Cartão de débito",
        "pix" => "Pix",
        _ => return Err("Forma de pagamento inválida."),
    };
    if due > MAX_SAFE {
        return Err("Valor do pedido inválido.");
    }
    let supplied = if raw["changeForCents"].is_null() {
        None
    } else {
        Some(raw["changeForCents"].as_u64().ok_or("Troco inválido.")?)
    };
    if supplied.is_some_and(|v| method != "cash" || v < due || v > 1_000_000) {
        return Err("Troco inválido.");
    }
    Ok(Payment {
        method: method.into(),
        label,
        change_for_cents: supplied,
        change_cents: if total_known {
            supplied.map(|v| v - due)
        } else {
            None
        },
        status: "pending",
        provider: "manual",
    })
}
pub fn normalize_phone(raw: &str) -> Option<String> {
    let mut phone: String = raw
        .bytes()
        .filter(u8::is_ascii_digit)
        .map(char::from)
        .collect();
    if phone.starts_with("55") && matches!(phone.len(), 12 | 13) {
        phone.drain(..2);
    }
    let b = phone.as_bytes();
    if matches!(b.len(), 10 | 11) && b[0] != b'0' && (b.len() == 10 || b[2] == b'9') {
        Some(phone)
    } else {
        None
    }
}
pub fn request_id(raw: &str) -> bool {
    let b = raw.as_bytes();
    b.len() == 36
        && b[14] == b'4'
        && matches!(b[19], b'8' | b'9' | b'a' | b'A' | b'b' | b'B')
        && b.iter().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        })
}
/// Must be constructed by the server/database adapter from its trusted clock;
/// never deserialize this from a customer request. No timezone crate needed:
/// the PostgreSQL adapter supplies the civil date/day/minute for America/Sao_Paulo.
#[derive(Debug, Clone, Copy)]
pub struct StoreClock<'a> {
    pub date: &'a str,
    pub weekday: u8,
    pub minute: u16,
    pub epoch_ms: i64,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct StoreStatus {
    pub open: bool,
    pub reason: &'static str,
}
fn shut(reason: &'static str) -> StoreStatus {
    StoreStatus {
        open: false,
        reason,
    }
}
fn valid_date(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 10
        || b[4] != b'-'
        || b[7] != b'-'
        || !b
            .iter()
            .enumerate()
            .all(|(i, c)| matches!(i, 4 | 7) || c.is_ascii_digit())
    {
        return false;
    }
    let Ok(y) = s[..4].parse::<u16>() else {
        return false;
    };
    let Ok(m) = s[5..7].parse::<u8>() else {
        return false;
    };
    let Ok(d) = s[8..].parse::<u8>() else {
        return false;
    };
    let max = match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if y % 4 == 0 && (y % 100 != 0 || y % 400 == 0) {
                29
            } else {
                28
            }
        }
        _ => 0,
    };
    y > 0 && d > 0 && d <= max
}
fn window_result(v: &Value, minute: u16) -> Result<bool, &'static str> {
    let windows = v.as_array().ok_or("invalid_schedule")?;
    if windows.len() > 16 {
        return Err("invalid_schedule");
    }
    let pairs = windows
        .iter()
        .map(|w| {
            Ok((
                w["start"].as_str().ok_or("invalid_schedule")?.to_owned(),
                w["end"].as_str().ok_or("invalid_schedule")?.to_owned(),
            ))
        })
        .collect::<Result<Vec<_>, &str>>()?;
    in_windows(&pairs, minute).map_err(|_| "invalid_schedule")
}
/// Server adapter must supply the parsed override expiry as epoch milliseconds.
pub fn store_status(
    config: &Value,
    clock: Option<StoreClock<'_>>,
    override_until_ms: Option<i64>,
) -> StoreStatus {
    if config["accepting_orders"] == false {
        return shut("emergency_closed");
    }
    if config["time_zone"] != "America/Sao_Paulo"
        || config["accepting_orders"] != true
        || config["enforce_opening_hours"] != true
    {
        return shut("invalid_config");
    }
    let Some(c) = clock else {
        return shut("status_unavailable");
    };
    if c.weekday > 6 || c.minute >= 1440 || !valid_date(c.date) {
        return shut("invalid_clock");
    }
    match config["manual_state"].as_str() {
        Some("auto") => {}
        Some("open" | "closed") => {
            let Some(until) = override_until_ms else {
                return shut("invalid_override");
            };
            if until > c.epoch_ms {
                return if config["manual_state"] == "open" {
                    StoreStatus {
                        open: true,
                        reason: "manual_open",
                    }
                } else {
                    shut("manual_closed")
                };
            }
        }
        _ => return shut("invalid_config"),
    }
    let Some(weekly) = config["weekly_schedule"].as_object() else {
        return shut("invalid_schedule");
    };
    let Some(exceptions) = config["holiday_exceptions"].as_object() else {
        return shut("invalid_schedule");
    };
    if weekly.len() != 7
        || (0..7).any(|d| {
            weekly
                .get(&d.to_string())
                .is_none_or(|v| window_result(v, c.minute).is_err())
        })
        || exceptions.len() > 200
        || exceptions
            .iter()
            .any(|(date, v)| !valid_date(date) || window_result(v, c.minute).is_err())
    {
        return shut("invalid_schedule");
    }
    let exception = exceptions.get(c.date);
    let Some(w) = exception.or_else(|| weekly.get(&c.weekday.to_string())) else {
        return shut("invalid_schedule");
    };
    match window_result(w, c.minute) {
        Ok(open) => StoreStatus {
            open,
            reason: match (exception.is_some(), open) {
                (true, true) => "exception_open",
                (true, false) => "exception_closed",
                (false, true) => "scheduled_open",
                (false, false) => "scheduled_closed",
            },
        },
        Err(_) => shut("invalid_schedule"),
    }
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckoutIntent {
    pub request_id: String,
    pub name: String,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub link_account: bool,
    pub lines: Vec<OrderLine>,
    pub note: String,
    pub fulfillment: Value,
    pub challenge: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ValidatedIntent {
    pub request_id: String,
    pub name: String,
    pub phone: Option<String>,
    pub lines: Vec<PricedLine>,
    pub note: String,
    pub fulfillment: Fulfillment,
    pub subtotal_cents: u64,
    pub delivery_fee_cents: Option<u64>,
    pub total_cents: Option<u64>,
    pub prepaid_pix: bool,
}
/// Pure validation only. Does not authorize a session, verify a Turnstile token,
/// persist a purchase, contact Telegram, or authorize payment.
pub fn validate_intent(
    raw: CheckoutIntent,
    catalog: &Value,
    areas: &Value,
    status: StoreStatus,
    digital: bool,
) -> Result<ValidatedIntent, &'static str> {
    validate_intent_for_mode(raw,catalog,areas,status,if digital{CheckoutMode::Digital}else{CheckoutMode::WhatsAppPreorder})
}
pub fn validate_intent_for_mode(
    raw: CheckoutIntent,
    catalog: &Value,
    areas: &Value,
    status: StoreStatus,
    mode: CheckoutMode,
) -> Result<ValidatedIntent, &'static str> {
    if !status.open {
        return Err("STORE_CLOSED");
    }
    if !request_id(&raw.request_id)
        || raw.name.encode_utf16().count() > 80
        || raw.name.contains(['\r', '\n'])
        || raw.note.encode_utf16().count() > 400
        || raw.challenge.is_empty()
        || raw.challenge.len() > 2048
    {
        return Err("Pedido inválido.");
    }
    let name = bounded(&Value::String(raw.name), 1, 80)?;
    let note = bounded(&Value::String(raw.note), 0, 400)?;
    let f = fulfillment_for_mode(&raw.fulfillment, areas, mode)?;
    let guest = mode == CheckoutMode::Digital
        && matches!(f, Fulfillment::Table { .. })
        && raw.phone.as_deref().unwrap_or("").is_empty();
    let phone = if guest {
        None
    } else {
        Some(normalize_phone(raw.phone.as_deref().unwrap_or("")).ok_or("Telefone inválido.")?)
    };
    let lines = price_order(catalog, &raw.lines)?;
    let subtotal = lines
        .iter()
        .try_fold(0u64, |sum, l| {
            sum.checked_add(l.cents.checked_mul(u64::from(l.quantity))?)
        })
        .filter(|n| *n <= MAX_SAFE)
        .ok_or("Valor do pedido inválido.")?;
    let fee = match &f {
        Fulfillment::Delivery { city, .. } => delivery_fee(
            city,
            raw.fulfillment["neighborhood"].as_str().unwrap_or(""),
            areas,
        ),
        _ => Some(0),
    };
    let total = match fee {
        Some(v) => Some(
            subtotal
                .checked_add(v)
                .filter(|n| *n <= MAX_SAFE)
                .ok_or("Valor do pedido inválido.")?,
        ),
        None => None,
    };
    let prepaid_pix = prepaid(&f, areas);
    Ok(ValidatedIntent {
        request_id: raw.request_id,
        name,
        phone,
        lines,
        note,
        fulfillment: f,
        subtotal_cents: subtotal,
        delivery_fee_cents: fee,
        total_cents: total,
        prepaid_pix,
    })
}
