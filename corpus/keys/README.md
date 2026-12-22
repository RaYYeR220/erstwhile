# TEST signing keys

`python -m corpus.build` creates two self-signed RSA-3072 key pairs here on its first run. They sign the corpus documents for technique T6 and control B3. The certificate subjects say "TEST ... (not for production use)". They protect nothing, nothing trusts them, and they must never be used outside this corpus.

* `issuer.*` stands in for the issuing institution's signing key.
* `countersigner.*` stands in for a second approver.

The key files are not versioned. A rebuild on another machine therefore signs with different keys, so signed samples differ byte-for-byte from the pinned set while every other document is reproduced exactly. Keep the generated keys to rebuild identically on one machine.
