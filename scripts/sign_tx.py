#!/usr/bin/env python3
"""Sign a legacy (type-0, EIP-155) tx with the aa agent-EVM wallet.

Reads a JSON tx request on stdin, signs with the vault key (never
extracted), prints {"raw": "0x...", "hash": "0x..."} on stdout.

Request fields: nonce, gasPrice, gas, to, value, data, chainId.
Modeled on ~/workspace/genlayer/sign_legacy_tx.py (burner label), but for
the agent EVM wallet id-ly8iqw-evm-agent.
"""
import json
import sys

sys.path.insert(0, "/home/hatch/workspace/airdrop-agent")
from aa import vault


def to_int(v):
    if isinstance(v, int):
        return v
    if isinstance(v, str):
        return int(v, 16) if v.startswith(("0x", "0X")) else int(v)
    return int(v)


def main():
    req = json.load(sys.stdin)
    acct = vault.load_evm("id-ly8iqw-evm-agent")
    assert acct.address.lower() == "0xca784a21cd131c46b2029315fee32183d75b6ba8", (
        f"vault address mismatch: {acct.address}"
    )
    tx = {
        "nonce": to_int(req["nonce"]),
        "gasPrice": to_int(req.get("gasPrice", 0)),
        "gas": to_int(req["gas"]),
        "to": req["to"],
        "value": to_int(req.get("value", 0)),
        "data": req.get("data", "0x"),
        "chainId": to_int(req["chainId"]),
    }
    signed = acct.sign_transaction(tx)
    raw = signed.raw_transaction if hasattr(signed, "raw_transaction") else signed.rawTransaction
    print(json.dumps({"raw": "0x" + raw.hex(), "hash": "0x" + signed.hash.hex()}))


if __name__ == "__main__":
    main()
