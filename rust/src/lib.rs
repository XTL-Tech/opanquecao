//! Pure business rules migrated from the legacy implementation.
//! Not yet connected to production endpoints or UI.
use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_SAFE: u64 = 9_007_199_254_740_991;

pub fn normalize_cpf(input: &str) -> Result<String, &'static str> {
    let input = input.trim();
    let b = input.as_bytes();
    let formatted = b.len() == 14
        && b[3] == b'.'
        && b[7] == b'.'
        && b[11] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| matches!(i, 3 | 7 | 11) || c.is_ascii_digit());
    if !(formatted || (b.len() == 11 && b.iter().all(u8::is_ascii_digit))) {
        return Err("Informe um CPF válido.");
    }
    let cpf: String = input.chars().filter(char::is_ascii_digit).collect();
    let digits: Vec<u32> = cpf.bytes().map(|b| u32::from(b - b'0')).collect();
    if digits.iter().all(|d| *d == digits[0]) {
        return Err("Informe um CPF válido.");
    }
    for n in [9usize, 10] {
        let sum: u32 = digits[..n]
            .iter()
            .enumerate()
            .map(|(i, d)| d * (n + 1 - i) as u32)
            .sum();
        if (sum * 10) % 11 % 10 != digits[n] {
            return Err("Informe um CPF válido.");
        }
    }
    Ok(cpf)
}

pub fn reward_cents(subtotal: u64) -> Result<u64, &'static str> {
    if subtotal > MAX_SAFE {
        return Err("Valor inválido");
    }
    Ok(subtotal / 20)
}

pub fn parse_brl_cents(input: &str) -> Option<u64> {
    let rest = input.strip_prefix("R$")?.trim_start();
    let (whole, fraction) = rest.split_once(',')?;
    if whole.is_empty()
        || fraction.len() != 2
        || !whole.bytes().all(|c| c.is_ascii_digit())
        || !fraction.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let cents = whole
        .parse::<u64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(fraction.parse().ok()?)?;
    (cents <= MAX_SAFE).then_some(cents)
}

pub fn parse_minutes(input: &str) -> Option<u16> {
    let b = input.as_bytes();
    if b.len() != 5 || b[2] != b':' || ![b[0], b[1], b[3], b[4]].iter().all(u8::is_ascii_digit) {
        return None;
    }
    let hour: u16 = input[..2].parse().ok()?;
    let minute: u16 = input[3..].parse().ok()?;
    (hour < 24 && minute < 60).then_some(hour * 60 + minute)
}

pub fn in_windows(windows: &[(String, String)], minute: u16) -> Result<bool, &'static str> {
    if windows.len() > 16 || minute >= 1440 {
        return Err("Horários inválidos");
    }
    let mut open = false;
    for (start, end) in windows {
        let start = parse_minutes(start).ok_or("Faixa inválida")?;
        let end = parse_minutes(end).ok_or("Faixa inválida")?;
        if start >= end {
            return Err("Faixa inválida");
        }
        open |= minute >= start && minute < end;
    }
    Ok(open)
}

fn items<'a>(catalog: &'a Value, category: &str) -> Option<&'a Vec<Value>> {
    catalog
        .get("categorias")?
        .as_array()?
        .iter()
        .find(|c| c.get("id").and_then(Value::as_str) == Some(category))?
        .get("itens")?
        .as_array()
}
fn available(item: &Value) -> bool {
    item.get("available") != Some(&Value::Bool(false))
}
fn find_item<'a>(catalog: &'a Value, category: &str, product: &str) -> Option<&'a Value> {
    items(catalog, category)?
        .iter()
        .find(|v| v.get("nome").and_then(Value::as_str) == Some(product))
}
pub fn minimum_reward_cents(catalog: &Value) -> Option<u64> {
    items(catalog, "panquecas-doces")?
        .iter()
        .filter(|v| available(v))
        .filter_map(|v| parse_brl_cents(v.get("tamanhos")?.get("M")?.as_str()?))
        .filter(|v| *v > 0)
        .min()
}
pub fn public_catalog(catalog: &Value) -> Result<Value, &'static str> {
    let mut out = catalog.clone();
    for category in out
        .get_mut("categorias")
        .and_then(Value::as_array_mut)
        .ok_or("Cardápio inválido")?
    {
        category
            .get_mut("itens")
            .and_then(Value::as_array_mut)
            .ok_or("Cardápio inválido")?
            .retain(available);
    }
    Ok(out)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OrderLine {
    pub category: String,
    pub product: String,
    pub option: String,
    pub quantity: u32,
    pub note: String,
    #[serde(default)]
    pub flavors: Option<Vec<String>>,
    #[serde(default)]
    pub free_extras: Option<Vec<String>>,
    #[serde(default)]
    pub paid_extras: Option<Vec<String>>,
}
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PricedLine {
    pub category: String,
    pub product: String,
    pub option: String,
    pub quantity: u32,
    pub note: String,
    pub flavors: Vec<String>,
    pub free_extras: Vec<String>,
    pub paid_extras: Vec<String>,
    pub cents: u64,
}
fn acai_size(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    s.strip_suffix("ml")
        .is_some_and(|v| !v.is_empty() && v.bytes().all(|b| b.is_ascii_digit()))
}
fn option_price(item: &Value, option: &str) -> Option<u64> {
    let price = if let Some(sizes) = item.get("tamanhos").filter(|v| !v.is_null()) {
        sizes.get(option)?.as_str()?
    } else if let Some(sizes) = item.get("tamanhos_acai").filter(|v| !v.is_null()) {
        if !acai_size(option) {
            return None;
        }
        sizes
            .as_array()?
            .iter()
            .find(|v| v.get("tamanho").and_then(Value::as_str) == Some(option))?
            .get("preco")?
            .as_str()?
    } else {
        if option != "Único" {
            return None;
        }
        item.get("preco")?.as_str()?
    };
    parse_brl_cents(price)
}
fn valid_flavor(catalog: &Value, category: &str, name: &str) -> bool {
    find_item(catalog, category, name).is_some_and(available)
}
fn unique(values: &[String]) -> bool {
    let set: std::collections::HashSet<_> = values.iter().collect();
    set.len() == values.len()
}
pub fn price_order(catalog: &Value, lines: &[OrderLine]) -> Result<Vec<PricedLine>, &'static str> {
    if lines.is_empty() || lines.len() > 25 {
        return Err("Carrinho inválido.");
    }
    lines
        .iter()
        .map(|line| {
            let invalid = "Confira as opções e quantidades do carrinho.";
            let item = find_item(catalog, &line.category, &line.product).ok_or(invalid)?;
            if !available(item) {
                return Err("Produto temporariamente indisponível. Atualize seu carrinho.");
            }
            if !(1..=10).contains(&line.quantity) || line.note.encode_utf16().count() > 160 {
                return Err(invalid);
            }
            let mut cents = option_price(item, &line.option).ok_or(invalid)?;
            let flavors = line.flavors.clone().unwrap_or_default();
            let required = if line.category == "panquecas-2-sabores" {
                match line.product.as_str() {
                    "Panqueca Meio a Meio (2 Sabores Salgados)" => Some(["panquecas-salgadas"; 2]),
                    "Panqueca Meio a Meio (2 Sabores Doces)" => Some(["panquecas-doces"; 2]),
                    "Panqueca Meio a Meio (Salgada e Doce)" => {
                        Some(["panquecas-salgadas", "panquecas-doces"])
                    }
                    _ => None,
                }
            } else {
                None
            };
            if let Some(categories) = required {
                if flavors.len() != 2
                    || flavors[0] == flavors[1]
                    || !categories
                        .iter()
                        .zip(&flavors)
                        .all(|(c, f)| valid_flavor(catalog, c, f))
                {
                    return Err("Escolha dois sabores válidos e diferentes para a panqueca.");
                }
            } else if !flavors.is_empty() {
                return Err("Este produto não permite seleção de sabores.");
            }
            let free = line.free_extras.clone().unwrap_or_default();
            let paid = line.paid_extras.clone().unwrap_or_default();
            let extra_err = "Confira os complementos e adicionais do produto.";
            if !unique(&free) || !unique(&paid) {
                return Err(extra_err);
            }
            if let Some(sizes) = item.get("tamanhos_acai").and_then(Value::as_array) {
                let size = sizes.iter().find(|v| {
                    v.get("tamanho").and_then(Value::as_str) == Some(line.option.as_str())
                });
                let limit = size
                    .and_then(|v| v.get("obs")?.as_str())
                    .and_then(|s| s.strip_suffix(" complementos grátis"))
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
                let tags = item.get("tags").and_then(Value::as_array);
                if free.len() > limit
                    || free.iter().any(|n| {
                        !tags.is_some_and(|ts| ts.iter().any(|t| t.as_str() == Some(n.as_str())))
                    })
                {
                    return Err(extra_err);
                }
                for n in &paid {
                    let extra = sizes
                        .iter()
                        .find(|v| {
                            v.get("obs").and_then(Value::as_str) == Some("Adicional pago")
                                && v.get("tamanho").and_then(Value::as_str) == Some(n.as_str())
                        })
                        .ok_or(extra_err)?;
                    let cost = extra
                        .get("preco")
                        .and_then(Value::as_str)
                        .and_then(parse_brl_cents)
                        .ok_or(extra_err)?;
                    cents = cents
                        .checked_add(cost)
                        .filter(|n| *n <= MAX_SAFE)
                        .ok_or(invalid)?;
                }
            } else if !free.is_empty() || !paid.is_empty() {
                return Err(extra_err);
            }
            Ok(PricedLine {
                category: line.category.clone(),
                product: line.product.clone(),
                option: line.option.clone(),
                quantity: line.quantity,
                note: line.note.trim().to_owned(),
                flavors,
                free_extras: free,
                paid_extras: paid,
                cents,
            })
        })
        .collect()
}

pub mod commerce;

pub mod runtime_policy;
