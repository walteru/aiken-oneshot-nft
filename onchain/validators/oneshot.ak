//// NFT one-shot: una minting policy que solo permite acuñar UNA vez.
////
//// La política se parametriza con una `OutputReference` (la "semilla") y con el
//// nombre del activo. Como una UTxO se puede gastar una sola vez, solo una
//// transacción en toda la historia de la cadena puede consumir la semilla, y
//// por lo tanto solo esa transacción puede acuñar. Además se exige acuñar
//// exactamente 1 unidad del nombre previsto: el resultado es un NFT único.
////
//// La quema no necesita la semilla: alcanza con quemar exactamente 1 unidad.

use aiken/collection/dict
use aiken/collection/list
use cardano/address
use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Input, NoDatum, Output, OutputReference, Transaction}

pub type Action {
  Mint
  Burn
}

validator oneshot(seed: OutputReference, token_name: AssetName) {
  mint(redeemer: Action, policy_id: PolicyId, self: Transaction) {
    let minted = assets.tokens(self.mint, policy_id) |> dict.to_pairs
    when redeemer is {
      Mint -> and {
          consumes(self, seed),
          minted == [Pair(token_name, 1)],
        }
      Burn -> minted == [Pair(token_name, -1)]
    }
  }

  else(_) {
    fail @"solo se admite el propósito mint"
  }
}

fn consumes(tx: Transaction, ref: OutputReference) -> Bool {
  list.any(tx.inputs, fn(input: Input) { input.output_reference == ref })
}

// ---------------------------------------------------------------- Tests ----

const seed_ref =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000001",
    output_index: 0,
  }

const other_ref =
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000002",
    output_index: 0,
  }

const name: AssetName = "MiNFT"

const policy: PolicyId =
  #"00000000000000000000000000000000000000000000000000000abc"

fn input(ref: OutputReference) -> Input {
  Input {
    output_reference: ref,
    output: Output {
      address: address.from_verification_key(
        #"00000000000000000000000000000000000000000000000000000001",
      ),
      value: assets.from_lovelace(2_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

fn tx(
  inputs: List<OutputReference>,
  mint: List<(AssetName, Int)>,
) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: list.map(inputs, input),
    mint: list.foldl(
      mint,
      assets.zero,
      fn((n, q), acc) { assets.add(acc, policy, n, q) },
    ),
  }
}

test mint_una_unidad_consumiendo_la_semilla() {
  oneshot.mint(seed_ref, name, Mint, policy, tx([seed_ref], [(name, 1)]))
}

test mint_rechaza_mas_de_una_unidad() fail {
  oneshot.mint(seed_ref, name, Mint, policy, tx([seed_ref], [(name, 2)]))
}

test mint_rechaza_otro_nombre() fail {
  oneshot.mint(seed_ref, name, Mint, policy, tx([seed_ref], [("Otro", 1)]))
}

test mint_rechaza_nombre_valido_mas_otro_nombre() fail {
  oneshot.mint(
    seed_ref,
    name,
    Mint,
    policy,
    tx([seed_ref], [(name, 1), ("Otro", 1)]),
  )
}

test mint_rechaza_sin_consumir_la_semilla() fail {
  oneshot.mint(seed_ref, name, Mint, policy, tx([other_ref], [(name, 1)]))
}

/// Segundo mint con la MISMA política (misma semilla y nombre): la semilla ya
/// se gastó en el primero, así que la tx nueva no puede incluirla.
test segundo_mint_de_la_misma_politica_falla() fail {
  let primero = oneshot.mint(
    seed_ref,
    name,
    Mint,
    policy,
    tx([seed_ref], [(name, 1)]),
  )
  let segundo = oneshot.mint(
    seed_ref,
    name,
    Mint,
    policy,
    tx([other_ref], [(name, 1)]),
  )
  primero && segundo
}

test burn_una_unidad_sin_la_semilla() {
  oneshot.mint(seed_ref, name, Burn, policy, tx([other_ref], [(name, -1)]))
}

test burn_no_permite_acunar() fail {
  oneshot.mint(seed_ref, name, Burn, policy, tx([seed_ref], [(name, 1)]))
}

test burn_rechaza_otro_nombre() fail {
  oneshot.mint(seed_ref, name, Burn, policy, tx([other_ref], [("Otro", -1)]))
}

test burn_rechaza_mas_de_una_unidad() fail {
  oneshot.mint(seed_ref, name, Burn, policy, tx([other_ref], [(name, -2)]))
}

test mint_sin_acunar_nada_falla() fail {
  oneshot.mint(seed_ref, name, Mint, policy, tx([seed_ref], []))
}
