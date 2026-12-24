module settlement_v2::config;

use sui::dynamic_field as df;
use sui::event;
use sui::object::{Self, ID, UID};
use sui::transfer;
use sui::tx_context::{Self, TxContext};

const MAX_TTL_MS: u64 = 7 * 24 * 60 * 60 * 1000;

public struct ProtocolConfig has key {
    id: UID,
    admin: address,
    treasury: address,
    paused: bool,
    version: u64,
}

public struct AdminCap has key, store { id: UID }

public struct AdminChanged has copy, drop {
    config: ID,
    old_admin: address,
    new_admin: address,
}

public struct AdminBindingKey has copy, drop, store { cap: ID }

fun init(ctx: &mut TxContext) {
    let admin = tx_context::sender(ctx);
    let cap = AdminCap { id: object::new(ctx) };
    let mut config = ProtocolConfig {
        id: object::new(ctx),
        admin,
        treasury: admin,
        paused: false,
        version: 1,
    };
    // A fresh deployment starts with its cap bound. Existing deployments can
    // bind once through bind_admin_cap after the upgrade.
    df::add(&mut config.id, AdminBindingKey { cap: object::id(&cap) }, true);
    transfer::transfer(cap, admin);
    transfer::share_object(config);
}

public fun assert_active(config: &ProtocolConfig) {
    assert!(!config.paused, 1);
}

public fun assert_ttl(_config: &ProtocolConfig, ttl_ms: u64) {
    assert!(ttl_ms > 0 && ttl_ms <= MAX_TTL_MS, 2);
}

public fun bind_admin_cap(cap: &AdminCap, config: &mut ProtocolConfig, ctx: &TxContext) {
    assert!(config.admin == tx_context::sender(ctx), 3);
    let key = AdminBindingKey { cap: object::id(cap) };
    if (!df::exists(&config.id, key)) df::add(&mut config.id, key, true);
}

/// Rotate the config admin. Requires both the current admin key and the
/// AdminCap, so a compromised hot key alone cannot seize control.
public fun set_admin(cap: &AdminCap, config: &mut ProtocolConfig, new_admin: address, ctx: &TxContext) {
    assert_admin_cap(cap, config, ctx);
    assert!(new_admin != @0x0, 5);
    let old_admin = config.admin;
    config.admin = new_admin;
    config.version = config.version + 1;
    event::emit(AdminChanged { config: object::id(config), old_admin, new_admin });
}

public fun set_paused(cap: &AdminCap, config: &mut ProtocolConfig, paused: bool, ctx: &TxContext) {
    assert_admin_cap(cap, config, ctx);
    config.paused = paused;
}

public fun set_treasury(cap: &AdminCap, config: &mut ProtocolConfig, treasury: address, ctx: &TxContext) {
    assert_admin_cap(cap, config, ctx);
    config.treasury = treasury;
}

fun assert_admin_cap(cap: &AdminCap, config: &ProtocolConfig, ctx: &TxContext) {
    assert!(config.admin == tx_context::sender(ctx), 3);
    assert!(df::exists(&config.id, AdminBindingKey { cap: object::id(cap) }), 4);
}

public fun admin_of(config: &ProtocolConfig): address { config.admin }
public fun treasury(config: &ProtocolConfig): address { config.treasury }
public fun version(config: &ProtocolConfig): u64 { config.version }
public fun paused(config: &ProtocolConfig): bool { config.paused }
public fun max_ttl_ms(): u64 { MAX_TTL_MS }

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx) }

/// Spec-only fixture: a protocol config with a known treasury.
#[mode(spec), ext(spec)]
public fun spec_config(treasury: address, ctx: &mut TxContext): ProtocolConfig {
    ProtocolConfig {
        id: object::new(ctx),
        admin: treasury,
        treasury,
        paused: false,
        version: 1,
    }
}

/// Spec-only teardown for the config fixture.
#[mode(spec), ext(spec)]
public fun spec_drop_config(config: ProtocolConfig) {
    let ProtocolConfig { id, .. } = config;
    object::delete(id);
}
