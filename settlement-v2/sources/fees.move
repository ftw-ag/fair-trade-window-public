module settlement_v2::fees;

use std::string::String;
use sui::event;
use sui::object::{Self, ID, UID};
use sui::table::{Self, Table};
use sui::transfer;
use sui::tx_context::{Self, TxContext};

const MAX_BPS: u64 = 1_000;
const MAX_PER_ITEM: u64 = 1_000_000_000;
const CASH_THRESHOLD: u64 = 500_000_000; // 500 USDC in 6-decimal base units
const U64_MAX: u64 = 18_446_744_073_709_551_615;
const ENotAdmin: u64 = 7;
const EInvalidAdmin: u64 = 8;

public struct FeeRule has copy, drop, store {
    cash_bps: u64,
    per_item: u64,
    min_fee: u64,
    max_fee: u64,
    enabled: bool,
}

public struct FeePolicy has key {
    id: UID,
    admin: address,
    coin_type: String,
    default: FeeRule,
    overrides: Table<String, FeeRule>,
    version: u64,
}

public struct FeeAdminCap has key, store { id: UID, policy: ID }

public struct AdminChanged has copy, drop {
    policy: ID,
    old_admin: address,
    new_admin: address,
}

public struct FeeChanged has copy, drop {
    policy: ID,
    version: u64,
    kind: u8,
}

fun init(ctx: &mut TxContext) {
    let policy = FeePolicy {
        id: object::new(ctx),
        admin: tx_context::sender(ctx),
        // Placeholder only. Production deployment must call set_coin_type with the full canonical USDC type.
        coin_type: b"usdc".to_string(),
        default: FeeRule {
            cash_bps: 10,
            per_item: 0,
            min_fee: 250_000,
            max_fee: 2_000_000_000_000,
            enabled: true,
        },
        overrides: table::new<String, FeeRule>(ctx),
        version: 1,
    };
    let cap = FeeAdminCap { id: object::new(ctx), policy: object::id(&policy) };
    transfer::share_object(policy);
    transfer::public_transfer(cap, tx_context::sender(ctx));
}

public fun new_rule(cash_bps: u64, per_item: u64, min_fee: u64, max_fee: u64, enabled: bool): FeeRule {
    assert!(cash_bps <= MAX_BPS && per_item <= MAX_PER_ITEM, 4);
    assert!(max_fee == 0 || min_fee <= max_fee, 5);
    FeeRule { cash_bps, per_item, min_fee, max_fee, enabled }
}

public fun cash_bps_of(rule: &FeeRule): u64 { rule.cash_bps }
public fun per_item_of(rule: &FeeRule): u64 { rule.per_item }
public fun min_fee_of(rule: &FeeRule): u64 { rule.min_fee }
public fun max_fee_of(rule: &FeeRule): u64 { rule.max_fee }
public fun enabled_of(rule: &FeeRule): bool { rule.enabled }

/// Move the policy admin role. Only the current admin can call this.
/// The FeeAdminCap remains separate, so a compromised cap still requires
/// the multisig admin to authorize policy changes.
public fun set_admin(policy: &mut FeePolicy, new_admin: address, ctx: &TxContext) {
    assert!(policy.admin == tx_context::sender(ctx), ENotAdmin);
    assert!(new_admin != @0x0, EInvalidAdmin);
    let old_admin = policy.admin;
    policy.admin = new_admin;
    policy.version = policy.version + 1;
    event::emit(AdminChanged { policy: object::id(policy), old_admin, new_admin });
}

public fun admin_of(policy: &FeePolicy): address { policy.admin }

/// The policy this cap is bound to. Used by fee governance modules to reject
/// a cap for the wrong policy before depositing it into a timelock.
public fun cap_policy(cap: &FeeAdminCap): ID { cap.policy }

public fun set_default(cap: &FeeAdminCap, policy: &mut FeePolicy, rule: FeeRule, ctx: &TxContext) {
    check(cap, policy, ctx);
    validate(&rule);
    policy.default = rule;
    policy.version = policy.version + 1;
    event::emit(FeeChanged { policy: object::id(policy), version: policy.version, kind: 0 });
}

public fun set_override(cap: &FeeAdminCap, policy: &mut FeePolicy, key: String, rule: FeeRule, ctx: &TxContext) {
    check(cap, policy, ctx);
    validate(&rule);
    if (table::contains(&policy.overrides, key)) {
        *table::borrow_mut(&mut policy.overrides, key) = rule;
    } else {
        table::add(&mut policy.overrides, key, rule);
    };
    policy.version = policy.version + 1;
    event::emit(FeeChanged { policy: object::id(policy), version: policy.version, kind: 1 });
}

public fun remove_override(cap: &FeeAdminCap, policy: &mut FeePolicy, key: String, ctx: &TxContext) {
    check(cap, policy, ctx);
    if (table::contains(&policy.overrides, key)) {
        table::remove(&mut policy.overrides, key);
    };
    policy.version = policy.version + 1;
    event::emit(FeeChanged { policy: object::id(policy), version: policy.version, kind: 2 });
}

public fun fee_for(policy: &FeePolicy, key: String): FeeRule {
    if (table::contains(&policy.overrides, key)) {
        *table::borrow(&policy.overrides, key)
    } else {
        policy.default
    }
}

public fun quote(policy: &FeePolicy, key: String, cash: u64, items: u64): u64 {
    quote_rule(&fee_for(policy, key), cash, items)
}

public fun quote_rule(rule: &FeeRule, cash: u64, items: u64): u64 {
    if (!rule.enabled) return 0;
    let cap = if (rule.max_fee == 0) U64_MAX else rule.max_fee;
    let base = if (rule.min_fee > cap) cap else rule.min_fee;
    let cash_fee = if (rule.cash_bps == 0 || cash <= CASH_THRESHOLD) 0
        else {
            let excess = cash - CASH_THRESHOLD;
            if (excess > U64_MAX / rule.cash_bps) U64_MAX
            else excess * rule.cash_bps / 10000
        };
    let item_fee = mul_capped(rule.per_item, items);
    let total = add_capped(add_capped(base, cash_fee, cap), item_fee, cap);
    if (rule.max_fee > 0 && total > rule.max_fee) rule.max_fee else total
}

fun add_capped(a: u64, b: u64, cap: u64): u64 {
    if (a >= cap || b >= cap - a) cap else a + b
}

fun mul_capped(a: u64, b: u64): u64 {
    if (a == 0 || b == 0) 0
    else if (a > U64_MAX / b) U64_MAX
    else a * b
}

public fun coin_type(policy: &FeePolicy): String { policy.coin_type }
public fun version(policy: &FeePolicy): u64 { policy.version }

/// Set the exact canonical fee/cash coin type. This must be a full
/// `type_name::with_defining_ids` string, not a ticker or substring.
public fun set_coin_type(cap: &FeeAdminCap, policy: &mut FeePolicy, coin_type: String, ctx: &TxContext) {
    check(cap, policy, ctx);
    assert!(!std::string::is_empty(&coin_type), 6);
    policy.coin_type = coin_type;
    policy.version = policy.version + 1;
    event::emit(FeeChanged { policy: object::id(policy), version: policy.version, kind: 3 });
}

#[test_only]
public fun set_coin_type_for_testing(policy: &mut FeePolicy, coin_type: String) {
    policy.coin_type = coin_type;
}

fun check(cap: &FeeAdminCap, policy: &FeePolicy, ctx: &TxContext) {
    assert!(cap.policy == object::id(policy), 1);
    assert!(policy.admin == tx_context::sender(ctx), 2);
}

fun validate(rule: &FeeRule) {
    assert!(rule.cash_bps <= MAX_BPS && rule.per_item <= MAX_PER_ITEM, 4);
    assert!(rule.max_fee == 0 || rule.min_fee <= rule.max_fee, 5);
}

#[test_only]
public fun init_for_testing(ctx: &mut TxContext) { init(ctx); }

#[test_only]
public fun spec_policy(ctx: &mut TxContext, coin_type: String, cash_bps: u64, per_item: u64, min_fee: u64, max_fee: u64, enabled: bool): FeePolicy {
    FeePolicy {
        id: object::new(ctx),
        admin: tx_context::sender(ctx),
        coin_type,
        default: FeeRule { cash_bps, per_item, min_fee, max_fee, enabled },
        overrides: table::new<String, FeeRule>(ctx),
        version: 1,
    }
}

#[test_only]
public fun spec_drop_policy(policy: FeePolicy) {
    transfer::share_object(policy);
}
