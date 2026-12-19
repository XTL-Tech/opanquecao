use opanquecao_core::runtime_policy::*;
#[test]
fn production_never_permits_demo() {
    assert_eq!(
        RuntimePolicy::from_config(Some("production"), Some("simulation"), Some("production")),
        Err(Denial::SimulationForbidden)
    );
    let p =
        RuntimePolicy::from_config(Some("production"), Some("real"), Some("production")).unwrap();
    assert!(!p.permits_simulation());
    for c in [
        Capability::Catalog,
        Capability::StoreHours,
        Capability::Orders,
        Capability::Identity,
        Capability::Payments,
        Capability::Notifications,
        Capability::Erp,
    ] {
        assert_eq!(p.authorize(c, false), Err(Denial::UnverifiedCapability));
        assert_eq!(p.authorize(c, true), Ok(()));
    }
}
#[test]
fn homologation_cannot_be_promoted_as_production() {
    assert_eq!(
        RuntimePolicy::from_config(Some("homologation"), Some("simulation"), Some("production")),
        Err(Denial::EnvironmentMismatch)
    );
    assert_eq!(
        RuntimePolicy::from_config(Some("homologation"), Some("real"), Some("preview")),
        Err(Denial::EnvironmentMismatch)
    );
    assert!(
        RuntimePolicy::from_config(Some("homologation"), Some("simulation"), Some("preview"))
            .unwrap()
            .permits_simulation()
    );
}
#[test]
fn missing_or_unknown_configuration_fails_closed() {
    assert_eq!(
        RuntimePolicy::from_config(None, Some("real"), Some("production")),
        Err(Denial::UnknownStage)
    );
    assert_eq!(
        RuntimePolicy::from_config(Some("production"), None, Some("production")),
        Err(Denial::InvalidBackend)
    );
    assert_eq!(
        RuntimePolicy::from_config(Some("production"), Some("real"), None),
        Err(Denial::EnvironmentMismatch)
    );
}
