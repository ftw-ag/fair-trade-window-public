#[test_only]
module settlement_v2::test_asset;
use std::string::String;
public struct TestAsset has key, store { id: sui::object::UID, name: String }
public fun new(name: String, ctx: &mut sui::tx_context::TxContext): TestAsset {
    TestAsset { id: sui::object::new(ctx), name }
}
