//! Release boundary: a production runtime must never select a demo implementation.
#![forbid(unsafe_code)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Development,
    Homologation,
    Production,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Backend {
    Real,
    Simulation,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Capability {
    Catalog,
    StoreHours,
    Orders,
    Identity,
    Payments,
    Notifications,
    Erp,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Denial {
    UnknownStage,
    InvalidBackend,
    SimulationForbidden,
    UnverifiedCapability,
    EnvironmentMismatch,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RuntimePolicy {
    stage: Stage,
    backend: Backend,
}
impl RuntimePolicy {
    /// Only trusted server configuration can construct a policy; never request input.
    /// No default environment or fallback to a simulation is permitted.
    pub fn from_config(
        stage: Option<&str>,
        backend: Option<&str>,
        deployment_stage: Option<&str>,
    ) -> Result<Self, Denial> {
        let stage = match stage {
            Some("development") => Stage::Development,
            Some("homologation") => Stage::Homologation,
            Some("production") => Stage::Production,
            _ => return Err(Denial::UnknownStage),
        };
        let backend = match backend {
            Some("real") => Backend::Real,
            Some("simulation") => Backend::Simulation,
            _ => return Err(Denial::InvalidBackend),
        };
        match (stage, deployment_stage) {
            (Stage::Production, Some("production"))
            | (Stage::Homologation, Some("preview"))
            | (Stage::Development, Some("development") | None) => {}
            _ => return Err(Denial::EnvironmentMismatch),
        }
        if stage == Stage::Production && backend != Backend::Real {
            return Err(Denial::SimulationForbidden);
        }
        if stage == Stage::Homologation && backend == Backend::Real {
            return Err(Denial::EnvironmentMismatch);
        }
        Ok(Self { stage, backend })
    }
    pub fn authorize(&self, _capability: Capability, verified: bool) -> Result<(), Denial> {
        if self.stage == Stage::Production && self.backend != Backend::Real {
            return Err(Denial::SimulationForbidden);
        }
        if !verified {
            return Err(Denial::UnverifiedCapability);
        }
        Ok(())
    }
    pub fn permits_simulation(&self) -> bool {
        self.stage != Stage::Production && self.backend == Backend::Simulation
    }
}
