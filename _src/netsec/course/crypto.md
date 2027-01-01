This section is for a working data engineer who has finished the fundamentals: you know what confidentiality, integrity and availability mean, you can talk about threats and trust boundaries, and you have seen TLS, HTTPS and certificates mentioned in the networking sections without opening them up. It assumes no mathematics beyond "a function that is easy one way and hard the other". Here we open the box. You will use the building blocks of cryptography the way engineers use them: as a small set of well-tested tools, each with one job and a known way to misuse it.

**What you will be able to do afterwards**

- Choose between symmetric encryption, hashing, HMAC, key exchange and digital signatures for a given problem, and explain why each exists.
- Explain why ECB is broken, why CBC alone is not enough, and why nonce reuse in AES-GCM is a disaster, and show the effect with real commands.
- Read an X.509 certificate with `openssl`, follow a certificate chain to a trusted root, and debug the common TLS failures (untrusted issuer, hostname mismatch, expired certificate, old protocol version).
- Walk through the TLS 1.3 handshake message by message, and say what forward secrecy, 0-RTT and mutual TLS (mTLS) add.
- Store passwords with Argon2id, scrypt or bcrypt rather than a fast hash, and explain key management with envelope encryption and a KMS.
- Say what post-quantum cryptography changes today, and list the mistakes that break real systems.

**The big picture.** Almost all practical cryptography is four ideas combined. **Symmetric encryption** (one shared secret key) hides data quickly. **Hash functions and MACs** (message authentication codes) detect change. **Public-key cryptography** lets two strangers agree on a secret (key exchange) and lets one party prove authorship (signatures) without sharing a secret first. **Randomness** feeds all of them: a key that can be guessed is not a key. Protocols such as TLS are recipes that combine these pieces: public-key methods to agree on a key and prove identity, then fast symmetric encryption for the actual data. The lesson of this section is that the algorithms are rarely the weak point. Mistakes in how they are combined, and in where keys live, are.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every example here ran on a Mac with OpenSSL 4.1.1 (from Homebrew), Python 3.15, Node 26 and `curl`. Every key in the examples is a throwaway generated for the demo, so the hex values you see will differ from yours, but the behaviour will not. Run `openssl version` first: the system `openssl` on a Mac can be an older LibreSSL with different options.

> **Pitfall:** Never invent your own cryptographic algorithm or protocol, and do not build one from primitives when a reviewed library offers a finished one. The demos below use low-level tools to teach how things work; production code should call a high-level library (libsodium, Tink, or your language's standard `crypto` library with an authenticated mode).

## Primitives

The primitives are the parts a protocol is built from. Each solves one narrow problem: hiding data, detecting tampering, agreeing on a key, proving authorship, and generating unpredictable values. Learn what each one promises and, just as important, what it does not promise. Most real failures come from using a primitive for a job it was never designed for, such as using a plain hash as a password check or encryption as if it proved who sent a message.

### Symmetric encryption: AES, modes of operation and authenticated encryption

::: plain
Think of a padlock where the same key locks and unlocks the box. Both people need a copy of the key, so the hard part is sharing it safely, but once they have it, locking is fast. AES is the standard lock design. A *mode* is how you apply that lock to a long message made of many blocks, and choosing the wrong way (locking every block identically) leaves visible patterns. *Authenticated* modes add a seal that breaks if anyone touches the box.
:::

**What it is.** A **symmetric cipher** uses the same secret key to encrypt and decrypt. **AES** (Advanced Encryption Standard, 2001) is the cipher almost everything uses. It is a **block cipher**: it turns exactly 16 bytes (128 bits) of input into 16 bytes of output under a key of 128, 192 or 256 bits. A block cipher on its own handles only one block, so real data needs a **mode of operation** that says how to handle many blocks. AES itself has never been practically broken; what goes wrong is the mode, the key handling or the missing integrity check.

**ECB: the mode you must never use.** Electronic Codebook encrypts each 16-byte block separately with the same key, so equal plaintext blocks give equal ciphertext blocks. Patterns in the data survive. Here an 80-byte message has the same 16 bytes repeated four times:

```bash
KEY=$(openssl rand -hex 32)          # throwaway demo key
IV=$(openssl rand -hex 16)
python3 -c "import sys; sys.stdout.buffer.write(b'ATTACK AT DAWN!!' * 4 + b'SECOND LINE HERE')" > pt.bin
echo "ECB:"; openssl enc -aes-256-ecb -K $KEY -in pt.bin | xxd -p -c 16
echo "CBC:"; openssl enc -aes-256-cbc -K $KEY -iv $IV -in pt.bin | xxd -p -c 16
```

```text
ECB:
e3d54db43c779dee6adfe403ee1f260f
e3d54db43c779dee6adfe403ee1f260f
e3d54db43c779dee6adfe403ee1f260f
e3d54db43c779dee6adfe403ee1f260f
601c2f4f55b8af9183bf9cb282fd0ab8
c0ffe7b05237a0796811ed50f53f6675
CBC:
7a1d0c9090fc563d48117f3f06830d99
5da32f98c2dab25e42d6fce4444c542e
9751c65ca1974cac2e7f5f8aa9a1610a
aec2e8d7807273a8bee453a6c824a17c
f02e930946d20c237f9201b4f8f495e2
ea1ff6e2a3af37ce839fb820937e978b
```

The first four ECB lines are identical, so an eavesdropper learns that the same content repeats, without the key. (The sixth line is padding: `openssl enc` pads to a whole number of blocks.) CBC (Cipher Block Chaining) mixes each plaintext block with the previous ciphertext block before encrypting, so repeats disappear. The famous "ECB penguin" image shows the same effect on a picture: the outline of the penguin stays visible.

**CBC and CTR: confidentiality without integrity.** CBC needs a random, unpredictable **IV** (initialisation vector) for every message; a fixed IV leaks whether two messages start the same. CTR (Counter mode) turns AES into a stream cipher: it encrypts a counter and XORs the result into the data. CTR is fast and parallel, but it is **malleable**: flipping a bit in the ciphertext flips the same bit in the plaintext. An attacker who knows the layout of the message can change it without the key:

```python
import os, subprocess

def ctr(key_hex, iv_hex, data, decrypt=False):
    cmd = ["openssl", "enc"] + (["-d"] if decrypt else []) + ["-aes-256-ctr", "-K", key_hex, "-iv", iv_hex]
    return subprocess.run(cmd, input=data, capture_output=True, check=True).stdout

key, iv = os.urandom(32).hex(), os.urandom(16).hex()     # throwaway demo key
pt = b"role=viewer;amount=10"
ct = ctr(key, iv, pt)

# The attacker has no key. They only know the message layout and where "viewer" sits.
old, new = b"viewer", b"admin!"
pos = pt.index(old)
forged = bytearray(ct)
for i in range(len(old)):
    forged[pos + i] ^= old[i] ^ new[i]

print(ctr(key, iv, bytes(forged), decrypt=True))
```

```text
b'role=admin!;amount=10'
```

The receiver decrypts the tampered ciphertext without any error and reads `admin!`. The lesson: **encryption alone does not stop tampering**.

**Authenticated encryption (AEAD).** The fix is to encrypt and authenticate in one step. **AEAD** (Authenticated Encryption with Associated Data) outputs a ciphertext plus an **authentication tag**. Decryption checks the tag first and refuses to return anything if it is wrong. It can also bind **associated data** (AAD): data that is sent in clear, such as a header or record id, but must not be altered or moved. The two AEAD ciphers you will meet everywhere are **AES-GCM** and **ChaCha20-Poly1305**. Node's `crypto` module has GCM built in (the `openssl enc` command refuses AEAD modes: it prints `enc: AEAD ciphers not supported`):

```javascript
const c = require('crypto');
const key = c.randomBytes(32);                       // throwaway demo key

function seal(plaintext, aad) {
  const nonce = c.randomBytes(12);                   // 96-bit nonce, new for every message
  const x = c.createCipheriv('aes-256-gcm', key, nonce);
  x.setAAD(Buffer.from(aad));                        // authenticated but not encrypted
  const ct = Buffer.concat([x.update(plaintext), x.final()]);
  return { nonce, ct, tag: x.getAuthTag() };
}
function open(box, aad) {
  const d = c.createDecipheriv('aes-256-gcm', key, box.nonce);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(box.tag);
  return Buffer.concat([d.update(box.ct), d.final()]).toString();
}

const box = seal(Buffer.from('pay alice 100 GBP'), 'order-42');
console.log('ciphertext:', box.ct.length, 'bytes; tag:', box.tag.length, 'bytes');
console.log('decrypts to:', open(box, 'order-42'));

const flipped = { ...box, ct: Buffer.from(box.ct) };
flipped.ct[4] ^= 1;                                  // attacker flips one bit
try { open(flipped, 'order-42'); } catch (e) { console.log('bit flipped ->', e.message); }
try { open(box, 'order-43'); }     catch (e) { console.log('wrong AAD   ->', e.message); }
```

```text
ciphertext: 17 bytes; tag: 16 bytes
decrypts to: pay alice 100 GBP
bit flipped -> Unsupported state or unable to authenticate data
wrong AAD   -> Unsupported state or unable to authenticate data
```

Ciphertext is exactly as long as the plaintext (GCM is a stream-like mode, no padding), plus a 16-byte tag. One flipped bit, or the wrong associated data, and decryption fails instead of returning garbage.

**Nonce rules.** A **nonce** ("number used once") is a value that must never repeat under the same key. GCM uses a 96-bit nonce. Either a counter or 96 random bits works, but you must never encrypt two different messages with the same key and nonce. Store the nonce next to the ciphertext; it is not secret.

> **Pitfall:** Reusing a nonce with AES-GCM or any CTR-based mode is catastrophic, not merely weak. The keystream repeats, so XORing two ciphertexts cancels it and leaves the XOR of the plaintexts. In GCM it also leaks the authentication key, letting an attacker forge tags. Demonstrated below.

> **Tip:** Default choices: AES-256-GCM or ChaCha20-Poly1305 for data, a fresh random 96-bit nonce per message (or a counter you control), and a library that handles the nonce for you. If you cannot guarantee unique nonces, use a misuse-resistant mode such as AES-GCM-SIV (RFC 8452).

::: deeper
**Showing the keystream reuse.** `openssl enc` cannot do GCM, but CTR is the encryption half of GCM, so reusing an IV there shows exactly what happens. This script encrypts two messages under one key and one IV:

```python
import os, subprocess

def ctr(key_hex, iv_hex, data):
    return subprocess.run(["openssl", "enc", "-aes-256-ctr", "-K", key_hex, "-iv", iv_hex],
                          input=data, capture_output=True, check=True).stdout

key, iv = os.urandom(32).hex(), os.urandom(16).hex()      # throwaway demo key, and ONE iv used twice
p1 = b"pay alice 100 GBP"
p2 = b"pay mallo 999 GBP"
c1, c2 = ctr(key, iv, p1), ctr(key, iv, p2)

xor = lambda a, b: bytes(x ^ y for x, y in zip(a, b))
print("c1 xor c2:", xor(c1, c2).hex())
print("p1 xor p2:", xor(p1, p2).hex())
# An attacker who guesses or knows p1 now recovers p2 without the key:
print("recovered:", xor(xor(c1, c2), p1))
```

```text
c1 xor c2: 000000000c0d050f0a0008090900000000
p1 xor p2: 000000000c0d050f0a0008090900000000
recovered: b'pay mallo 999 GBP'
```

The two XORs are identical. Real attackers use known headers, file formats and English frequency to recover both plaintexts (this is the "many-time pad" problem).

**Why GCM limits exist.** NIST SP 800-38D limits a single key with random 96-bit nonces to about 2^32 messages, because the chance of a random nonce collision grows with volume. Protocols such as TLS avoid the issue by deriving nonces from a record counter and rotating keys.

**Padding oracles.** CBC with padding and no authentication enables padding-oracle attacks: if a server reveals whether the padding was valid (through an error message or timing), an attacker can decrypt the data a byte at a time. This is why "MAC-then-encrypt" designs in old TLS versions had a string of attacks (BEAST, Lucky 13, POODLE), and why TLS 1.3 allows only AEAD ciphers.

**Key sizes.** AES-128 is not weak. Its 128-bit security is far beyond brute force. AES-256 is chosen for a larger margin and because Grover's quantum algorithm would halve the effective strength (see the post-quantum topic).

**Hardware.** Modern CPUs (AES-NI on x86, the AES instructions on ARM) run AES at several gigabytes per second and in constant time. Without hardware support, ChaCha20-Poly1305 is faster and simpler to implement safely, which is why phones and TLS libraries offer both.

> **Interview:** "Why is ECB insecure, and what should you use?" ECB encrypts identical blocks identically, so it leaks structure. Use an AEAD mode, AES-GCM or ChaCha20-Poly1305, with a unique nonce per message. They provide confidentiality and integrity together.

> **Interview:** "What happens if you reuse a nonce in AES-GCM?" The keystream repeats: XORing the two ciphertexts gives the XOR of the plaintexts, and GCM's authentication key can be recovered, so forgeries become possible. Use a counter or fresh random nonces, or a nonce-misuse-resistant mode such as GCM-SIV.
:::

::: check
?? Why does ECB show patterns in the ciphertext while CBC does not?
ECB encrypts each 16-byte block independently, so identical plaintext blocks produce identical ciphertext blocks. CBC XORs each plaintext block with the previous ciphertext block (and the first with a random IV) before encrypting, so repeats are hidden.

?? What does "authenticated" add to encryption, and what is the AAD?
It adds a tag that detects any change to the ciphertext, so tampered data is rejected instead of decrypted. The AAD (associated data) is extra data, such as a header or record id, that is not encrypted but is covered by the tag, so it cannot be altered or swapped.

?? Is the nonce secret? What must be true of it?
No, it is stored or sent with the ciphertext. It must be unique for every message under the same key. Reuse breaks confidentiality and, in GCM, integrity as well.
:::

::: resources
- Video: [AES GCM (Advanced Encryption Standard in Galois Counter Mode) - Computerphile](https://www.youtube.com/watch?v=-fpVv_T4xwA) · how GCM works and why nonces matter
- Video: [Modes of Operation - Computerphile](https://www.youtube.com/watch?v=Rk0NIQfEXBA) · ECB, CBC and CTR explained with pictures
- Article: [Cryptographic Right Answers (Latacora)](https://www.latacora.com/blog/2018/04/03/cryptographic-right-answers/) · what to pick for each job, without the debate
- Article: [Block cipher mode of operation (Wikipedia)](https://en.wikipedia.org/wiki/Block_cipher_mode_of_operation) · the ECB penguin and a table of modes
- Docs: [NIST SP 800-38D: Galois/Counter Mode](https://csrc.nist.gov/pubs/sp/800/38/d/final) · the GCM specification and its nonce limits
- Spec: [RFC 8439: ChaCha20 and Poly1305 for IETF protocols](https://www.rfc-editor.org/rfc/rfc8439) · the other AEAD you will meet in TLS
- Book: [Crypto 101](https://www.crypto101.io/) · free introductory book; chapters on block ciphers and their modes
:::

### Hash functions, HMAC and integrity

::: plain
A hash function is a fingerprint machine. Feed it anything, a word or a whole film, and it gives back a short fixed-size fingerprint. The same input always gives the same fingerprint, a tiny change gives a completely different one, and you cannot work backwards from the fingerprint to the input. A fingerprint on its own proves nothing about who made the file, though. HMAC adds a secret ingredient so only someone holding the secret can produce the right fingerprint.
:::

**What a hash function does.** A **cryptographic hash function** maps input of any size to a fixed-size **digest**. It must be:

- **Preimage resistant**: given a digest, you cannot find an input that produces it.
- **Second-preimage resistant**: given an input, you cannot find another input with the same digest.
- **Collision resistant**: you cannot find any two different inputs with the same digest.

Try it with `openssl dgst` and Python's `hashlib`. Both give the same answer, and one changed letter changes everything:

```bash
printf 'hello' | openssl dgst -sha256
printf 'hellp' | openssl dgst -sha256
printf 'hello' | openssl dgst -sha3-256
python3 -c "import hashlib; print(hashlib.sha256(b'').hexdigest())"
```

```text
SHA2-256(stdin)= 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824
SHA2-256(stdin)= fdd7585e08c4e2afd71dcabdb4636c89d557a3f42db9e2040c8bbd1708aa4ce7
SHA3-256(stdin)= 3338be694f50c5f338814986cdf0686453a888b84f424d792af4b9202398f392
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
```

The last line is the SHA-256 of the empty string, a value you will see in many logs and test vectors. (On macOS, `shasum -a 256` gives the same digest as `openssl dgst -sha256`.)

**Which hash to use.**

| Algorithm | Digest | Status |
|---|---|---|
| MD5 | 128 bits | Broken for collisions. Use only for non-security checksums, and prefer not to. |
| SHA-1 | 160 bits | Broken for collisions (the SHAttered attack, 2017). Do not use for signatures or certificates. |
| SHA-256, SHA-384, SHA-512 (SHA-2) | 256 to 512 bits | The default choice. FIPS 180-4. |
| SHA3-256, SHA3-512 | 256 to 512 bits | Different internal design (a sponge, FIPS 202). A good alternative, not a replacement forced by any weakness in SHA-2. |
| BLAKE2, BLAKE3 | flexible | Very fast, widely used in tools; not in FIPS. |

**Where hashes are used.** File integrity (checksums beside downloads, container image digests such as `sha256:...`), content-addressed storage, Git object ids, deduplication, and as a building block inside signatures, HMAC, key derivation and Merkle trees (certificate transparency, blockchains). Note what a plain hash does not give you: anyone can compute it, so an attacker who changes a file can simply publish the new hash. A hash next to the data over the same untrusted channel protects only against accidents.

**HMAC: integrity with a secret.** A **MAC** (message authentication code) is a tag computed from the message and a shared secret key. Only someone with the key can produce or verify it. **HMAC** (RFC 2104) builds a MAC from any hash, for example HMAC-SHA-256. It is used to sign API requests (AWS Signature, webhook signatures), session cookies and JWT HS256 tokens.

```python
import hashlib, hmac

key = b"demo-key-not-secret"
msg = b"amount=100&to=alice"
tag = hmac.new(key, msg, hashlib.sha256).hexdigest()
print("hmac", tag)
# The verifier recomputes the tag and compares in constant time:
print(hmac.compare_digest(tag, hmac.new(key, msg, hashlib.sha256).hexdigest()))
```

```text
hmac 7d07e65f527ff233abc145a58c30b19bae4726cb0c4233da751d29f8ce41b43a
True
```

The shell gives the same tag, which confirms both tools implement the same standard:

```bash
printf 'amount=100&to=alice' | openssl dgst -sha256 -hmac demo-key-not-secret
# SHA2-256(stdin)= 7d07e65f527ff233abc145a58c30b19bae4726cb0c4233da751d29f8ce41b43a
```

> **Pitfall:** Compare tags with a **constant-time** function (`hmac.compare_digest` in Python, `crypto.timingSafeEqual` in Node, `MessageDigest.isEqual` in Java, `subtle.ConstantTimeCompare` in Go). An ordinary `==` stops at the first differing byte, so response time can reveal how many leading bytes were right, and an attacker can guess the tag one byte at a time.

> **Tip:** Webhook verification pattern: compute HMAC over the raw request body with the shared secret, compare in constant time, and also check a timestamp in the signed data to limit replay.

::: deeper
**Why `hash(secret + message)` is wrong: length extension.** SHA-256 (like SHA-1 and SHA-512) is built as a chain: the digest *is* the internal state after the last block. An attacker who knows `H(secret || msg)` and the length of the secret can load that digest as the starting state and keep hashing, producing a valid tag for `msg || padding || extra` without knowing the secret. This toy script does it against a server secret I made up (pure Python SHA-256 compression, about 40 lines, checked against the real `hashlib`):

```python
import hashlib, struct

K = [int(x, 16) for x in """428a2f98 71374491 b5c0fbcf e9b5dba5 3956c25b 59f111f1 923f82a4 ab1c5ed5
d807aa98 12835b01 243185be 550c7dc3 72be5d74 80deb1fe 9bdc06a7 c19bf174 e49b69c1 efbe4786 0fc19dc6 240ca1cc
2de92c6f 4a7484aa 5cb0a9dc 76f988da 983e5152 a831c66d b00327c8 bf597fc7 c6e00bf3 d5a79147 06ca6351 14292967
27b70a85 2e1b2138 4d2c6dfc 53380d13 650a7354 766a0abb 81c2c92e 92722c85 a2bfe8a1 a81a664b c24b8b70 c76c51a3
d192e819 d6990624 f40e3585 106aa070 19a4c116 1e376c08 2748774c 34b0bcb5 391c0cb3 4ed8aa4a 5b9cca4f 682e6ff3
748f82ee 78a5636f 84c87814 8cc70208 90befffa a4506ceb bef9a3f7 c67178f2""".split()]
rr = lambda x, n: ((x >> n) | (x << (32 - n))) & 0xffffffff

def compress(state, block):
    w = list(struct.unpack(">16I", block)) + [0] * 48
    for i in range(16, 64):
        s0 = rr(w[i-15], 7) ^ rr(w[i-15], 18) ^ (w[i-15] >> 3)
        s1 = rr(w[i-2], 17) ^ rr(w[i-2], 19) ^ (w[i-2] >> 10)
        w[i] = (w[i-16] + s0 + w[i-7] + s1) & 0xffffffff
    a, b, c, d, e, f, g, h = state
    for i in range(64):
        t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) & 0xffffffff
        t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) & 0xffffffff
        h, g, f, e, d, c, b, a = g, f, e, (d + t1) & 0xffffffff, c, b, a, (t1 + t2) & 0xffffffff
    return [(x + y) & 0xffffffff for x, y in zip(state, [a, b, c, d, e, f, g, h])]

def pad(total_len):
    return b"\x80" + b"\x00" * ((55 - total_len) % 64) + struct.pack(">Q", total_len * 8)

def sha256_from_state(state, data, already_len):
    """Continue hashing from a saved state: this is all the attack needs."""
    msg = data + pad(already_len + len(data))
    for i in range(0, len(msg), 64):
        state = compress(state, msg[i:i+64])
    return struct.pack(">8I", *state).hex()

# The server's secret. The attacker never sees it, only its length (guessed 16 here).
secret = b"0123456789abcdef"
msg = b"amount=100&to=alice"
tag = hashlib.sha256(secret + msg).hexdigest()           # naive MAC: H(secret || msg)

# Attacker: knows msg, tag and len(secret). Forges a valid tag for msg + padding + extra.
extra = b"&to=mallory"
state = list(struct.unpack(">8I", bytes.fromhex(tag)))
glue = pad(len(secret) + len(msg))
forged_msg = msg + glue + extra
forged_tag = sha256_from_state(state, extra, len(secret) + len(msg) + len(glue))

print("forged message:", forged_msg)
print("forged tag    :", forged_tag)
print("server accepts:", hashlib.sha256(secret + forged_msg).hexdigest() == forged_tag)
import hmac
h = lambda m: hmac.new(secret, m, hashlib.sha256).hexdigest()
print("HMAC, same trick:", h(forged_msg) == forged_tag)
```

```text
forged message: b'amount=100&to=alice\x80\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x01\x18&to=mallory'
forged tag    : 082e543e7765551ed42a7390f266a5b239f325cb591c8c666b0479ba91add5fe
server accepts: True
HMAC, same trick: False
```

The forged message carries binary padding in the middle, which many parsers would reject, but a parser that reads the last `to=` value would take `mallory`. HMAC's nested two-pass construction defeats this. SHA-3, and truncated SHA-2 variants such as SHA-384 and SHA-512/256, are not vulnerable because they do not expose their full internal state. This is a teaching toy on a secret I invented: use it only to understand why you must not build MACs by hand.

**Collisions and the birthday bound.** A hash with an n-bit digest needs about 2^(n/2) work to find a collision, so SHA-256 gives about 128-bit collision security. MD5 collisions now take seconds, and a chosen-prefix SHA-1 collision was demonstrated in practice, which is why browsers and CAs stopped accepting SHA-1 certificates.

**Hash is not encryption, and not a password store.** Hashes are deliberately fast (millions per second on one core: see the passwords topic for the measurement), which helps attackers guessing inputs from a small space such as passwords, phone numbers or emails. Use a slow password hash, or HMAC with a secret key, in those cases.

**Version notes.** SHA-3 was standardised in 2015 (FIPS 202) after a public competition. It was chosen as a backup with a different design, not because SHA-2 was weak.

> **Interview:** "What is the difference between a hash, a MAC and a signature?" A hash has no key: it detects accidental change and anyone can compute it. A MAC uses a shared secret key, so only key holders can create or verify the tag (integrity plus authenticity between two parties). A signature uses a private key to sign and a public key to verify, so anyone can verify but only the owner can sign, and it also gives non-repudiation.

> **Interview:** "Why not use `SHA256(key + message)` as a MAC?" Length extension: the digest exposes the hash's internal state, so an attacker can append data and compute a valid tag without the key. Use HMAC, which is designed to avoid this.
:::

::: check
?? Name the three properties of a cryptographic hash function.
Preimage resistance (cannot recover an input from a digest), second-preimage resistance (cannot find another input with the same digest as a given one) and collision resistance (cannot find any two inputs with the same digest).

?? A download page shows a SHA-256 checksum next to the file. What does it protect against, and what does it not?
It detects accidental corruption, and malicious change if the checksum comes from a trusted channel different from the file (for example a signed release page). If both are served from the same compromised place, the attacker changes both.

?? Why use `hmac.compare_digest` rather than `==`?
Ordinary comparison returns at the first mismatch, so timing can leak how many leading bytes matched. A constant-time comparison takes the same time whatever the input.
:::

::: resources
- Video: [SHA2 Fatal Flaw? (Hash Length Extension Attack) - Computerphile](https://www.youtube.com/watch?v=gOIBUe1fjX0) · why hash(secret + message) fails
- Video: [Hashing Algorithms and Security - Computerphile](https://www.youtube.com/watch?v=b4b8ktEV4Bg) · what makes a hash secure, and collisions
- Video: [MAC / HMAC - Message Authentication Code (Practical Networking)](https://www.youtube.com/watch?v=fzMIjWFYQl0) · short, clear intro to MAC and HMAC
- Article: [SHAttered: the first SHA-1 collision](https://shattered.io/) · the 2017 result that ended SHA-1 for signatures
- Spec: [RFC 2104: HMAC](https://www.rfc-editor.org/rfc/rfc2104) · the construction, short and readable
- Docs: [Python hmac and hashlib](https://docs.python.org/3/library/hmac.html) · `compare_digest` and the HMAC API
- Blog: [Cryptographic Right Answers (Latacora)](https://www.latacora.com/blog/2018/04/03/cryptographic-right-answers/) · which hash and MAC to pick
:::

### Public-key cryptography: RSA, elliptic curves and key exchange

::: plain
Imagine a postbox with a slot anyone can drop letters into, but only you have the key to open it. You can print the address of the postbox on a billboard; that is your public key. Separately, two strangers shouting paint colours across a room can end up sharing a secret colour that the audience cannot work out: that is key exchange. Public-key cryptography is slow, so it is used to set up a secret, and the secret then does the heavy lifting.
:::

**The problem.** Symmetric encryption needs a shared key, and you cannot share it safely over a channel that someone is listening to. **Public-key** (asymmetric) cryptography solves this with key pairs: a **public key** you share freely and a **private key** you never share, linked by mathematics that is easy to compute forwards and infeasible to reverse.

**Three jobs, often confused.**

| Job | What it does | Examples |
|---|---|---|
| Key exchange (key agreement) | Two parties derive the same secret without sending it | Diffie-Hellman (DH), ECDH, X25519 |
| Public-key encryption | Encrypt to someone's public key; only their private key decrypts | RSA-OAEP |
| Digital signature | Sign with a private key; anyone verifies with the public key | RSA-PSS, ECDSA, Ed25519 (next topic) |

**Diffie-Hellman in a toy example.** Agree on public numbers `p = 23` and `g = 5`. Alice picks secret `a = 6` and sends `g^a mod p`; Bob picks `b = 15` and sends `g^b mod p`. Each raises the other's value to their own secret. Both get the same result, but an eavesdropper who sees only `p`, `g` and the two sent values must solve a **discrete logarithm**, which is infeasible for large numbers:

```python
p=23;g=5;a=6;b=15
A=pow(g,a,p);B=pow(g,b,p);print(A,B,pow(B,a,p),pow(A,b,p))
```

```text
8 19 2 2
```

`8` and `19` travel in the open; both sides end with `2`. Real DH uses numbers of 2,048 bits or more; elliptic-curve versions use much smaller keys for the same strength.

**X25519 with OpenSSL.** X25519 is the elliptic-curve DH function on Curve25519 (RFC 7748) used in TLS 1.3, SSH, WireGuard and Signal. Two parties generate key pairs, swap public keys, and derive the same 32-byte shared secret:

```bash
openssl genpkey -algorithm X25519 -out a.pem
openssl genpkey -algorithm X25519 -out b.pem
openssl pkey -in a.pem -pubout -out a.pub
openssl pkey -in b.pem -pubout -out b.pub
openssl pkeyutl -derive -inkey a.pem -peerkey b.pub -out s1.bin
openssl pkeyutl -derive -inkey b.pem -peerkey a.pub -out s2.bin
cmp s1.bin s2.bin && echo same; wc -c < s1.bin
```

```text
same
      32
```

Never use the raw shared secret directly as an encryption key. Feed it through a **KDF** (key derivation function) such as HKDF (RFC 5869), which is what TLS 1.3 does. The complete "key exchange, HKDF, AES-GCM" pattern, called hybrid encryption, appears in the last topic of this section.

[[fig:crypto_hybrid]]

**RSA.** RSA (1977) relies on the difficulty of factoring the product of two large primes. It can encrypt and sign, but only small amounts of data: a 2,048-bit key can encrypt less than 256 bytes. Use **OAEP** padding for encryption; the older PKCS#1 v1.5 encryption padding enables Bleichenbacher-style attacks.

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out r.pem
printf 'small secret' > s.txt
openssl pkeyutl -encrypt -inkey r.pem -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in s.txt -out s.enc
wc -c < s.enc
openssl pkeyutl -decrypt -inkey r.pem -pkeyopt rsa_padding_mode:oaep -pkeyopt rsa_oaep_md:sha256 -in s.enc
```

```text
     256
small secret
```

Twelve bytes of plaintext become 256 bytes of ciphertext. Trying 300 bytes fails on purpose, and the error text is:

```text
Public Key operation error
...error:0200006E:rsa routines:ossl_rsa_padding_add_PKCS1_OAEP_mgf1_ex:data too large for key size:crypto/rsa/rsa_oaep.c:99:
```

(I shortened the leading hex id from the real line.) This is why RSA is used to protect a small symmetric key, not your data.

**Why elliptic curves give smaller keys.** Factoring has sub-exponential attacks, so RSA keys must be large. The best known attacks on well-chosen elliptic curves are fully exponential, so 256-bit curves give about the same security as 3,072-bit RSA. Measured on the same machine, the public-key encodings (DER, which includes a few bytes of ASN.1 overhead):

| Key | Public key size (DER) | Approx. security |
|---|---|---|
| RSA-2048 | 294 bytes | about 112 bits |
| RSA-3072 | 422 bytes | about 128 bits |
| P-256 (secp256r1) | 91 bytes | about 128 bits |
| X25519 / Ed25519 | 44 bytes (32 bytes raw) | about 128 bits |

Smaller keys mean smaller certificates, faster handshakes and less bandwidth. Key generation is also faster for curves than for large RSA keys.

> **Pitfall:** Unauthenticated key exchange is open to a **man-in-the-middle** attack: an attacker runs one exchange with each side and relays traffic. DH gives you a secret with *someone*; signatures and certificates tell you *who*. That is why TLS pairs key exchange with a signed certificate.

> **Tip:** For new designs: X25519 (or P-256) for key agreement, Ed25519 or ECDSA P-256 for signatures, RSA 3072+ only where you must interoperate with older systems.

::: deeper
**Ephemeral keys and forward secrecy.** If each session uses a fresh throwaway key pair (ephemeral DH, written DHE or ECDHE), then stealing the server's long-term key later does not reveal past sessions, because the session secrets were never stored and cannot be recomputed. This property is **forward secrecy**. TLS 1.3 requires ephemeral key exchange. Old "RSA key transport" (the client encrypts the secret to the server's RSA key) has no forward secrecy and was removed in TLS 1.3.

**Curves to know.** P-256, P-384 and P-521 (NIST curves, FIPS 186) are widely required by compliance rules and supported by hardware. Curve25519 and Curve448 (RFC 7748) are designed for simple, constant-time, misuse-resistant implementations with few invalid-input pitfalls. Both families are acceptable.

**Validating public keys.** Accepting an attacker-chosen point not on the curve (an "invalid curve attack") can leak a private key in old ECDH code. Use libraries that validate inputs; X25519 was designed so that every 32-byte string is a valid input.

**Quantum impact.** Shor's algorithm would break RSA, DH and elliptic curves on a large enough quantum computer. Symmetric ciphers and hashes are only weakened (Grover), so doubling the key size is enough. See the post-quantum topic for what to do now.

**Performance.** Public-key operations cost thousands of times more CPU than AES. Every TLS handshake does a few of them, which is why connection reuse, session resumption and HTTP/2 multiplexing matter for server load.

> **Interview:** "Explain Diffie-Hellman." Each side picks a private value, sends a public value computed from a shared generator, and combines the other's public value with its own private value. Both arrive at the same secret; an eavesdropper would need to solve the discrete logarithm problem. It provides key agreement but not authentication, so it needs signatures or certificates to stop a man-in-the-middle.

> **Interview:** "Why is ECC preferred over RSA?" Equal security with far smaller keys, signatures and handshakes, and much faster key generation and signing. RSA needs about 3,072 bits to reach 128-bit security; a 256-bit curve does the same.
:::

::: check
?? Why is public-key encryption not used for bulk data?
It is thousands of times slower than symmetric encryption and limited in message size (RSA can encrypt only a little less than the key size). Protocols use it to agree on or protect a short symmetric key and use AES-GCM or ChaCha20-Poly1305 for the data.

?? What does forward secrecy protect against, and how is it achieved?
It protects past sessions if a long-term private key leaks later. It is achieved by using a fresh ephemeral key pair for each session's key exchange and discarding the private half afterwards.

?? Alice and Bob run Diffie-Hellman over a network where Mallory can modify traffic. What goes wrong without authentication?
Mallory runs separate exchanges with each of them and relays messages, reading or changing them. Authentication (a signed certificate or a pre-shared trust anchor) is needed to bind each public value to a real identity.
:::

::: resources
- Video: [Secret Key Exchange (Diffie-Hellman) - Computerphile](https://www.youtube.com/watch?v=NmM9HA2MQGI) · the paint-mixing analogy explained step by step
- Video: [Elliptic Curves - Computerphile](https://www.youtube.com/watch?v=NF1pwjL9-DE) · what the curve is and why it works
- Video: [Elliptic Curve Cryptography in less than 5 minutes (Practical Networking)](https://www.youtube.com/watch?v=rzSU2m8oN48) · key size versus RSA
- Article: [A (relatively easy to understand) primer on elliptic curve cryptography (Cloudflare)](https://blog.cloudflare.com/a-relatively-easy-to-understand-primer-on-elliptic-curve-cryptography/) · the best plain-English ECC article
- Spec: [RFC 7748: Elliptic curves for security (X25519, X448)](https://www.rfc-editor.org/rfc/rfc7748) · the key-exchange functions used in TLS 1.3
- Docs: [openssl-pkeyutl manual](https://docs.openssl.org/master/man1/openssl-pkeyutl/) · derive, encrypt, sign and verify from the command line
- Book: [Crypto 101](https://www.crypto101.io/) · free; the key exchange and RSA chapters
:::

### Digital signatures and certificates: RSA, ECDSA and Ed25519

::: plain
A wax seal on a letter proves who sealed it and that nobody has opened and changed the letter since. Only the owner of the seal ring can make the mark, but anyone who knows what the mark looks like can check it. A digital signature is the same idea with mathematics. A certificate is then a letter from a trusted authority saying "this seal belongs to this website", so you can recognise a seal you have never seen before.
:::

**What a signature gives you.** You sign with your **private key**; anyone verifies with your **public key**. A valid signature proves three things: the message came from the holder of the private key (**authenticity**), it has not changed since signing (**integrity**), and the signer cannot later plausibly deny it (**non-repudiation**, something a shared-key MAC cannot offer because both sides hold the key).

In practice you sign a **hash** of the message, not the message itself. That is why signature algorithms are named with their hash: `ecdsa-with-SHA256`. Ed25519 hashes internally.

**Signing is not "encrypting with the private key".** You may hear this phrase as an analogy for RSA, but it is wrong as a description, and it misleads people into thinking they can sign with a scheme that only encrypts. Encryption gives confidentiality to the holder of the private key; signing gives authenticity from the holder of the private key. Different padding and different algorithms, and each should be used only for its own purpose.

**Three signature families.**

| Scheme | Signature size | Notes |
|---|---|---|
| RSA-PSS (or PKCS#1 v1.5) | 256 bytes for a 2,048-bit key | Very widely supported; large; PSS is the modern padding |
| ECDSA (P-256 with SHA-256) | about 70 bytes (DER) | Needs a fresh secret random value for every signature (see Deeper) |
| Ed25519 | 64 bytes | Deterministic, fast, simple to use safely (RFC 8032) |

Sign and verify with Ed25519 using OpenSSL. `-rawin` tells `pkeyutl` to pass the whole file, since Ed25519 hashes it internally:

```bash
printf 'release v1.2.3 sha256=abc' > doc.txt
openssl genpkey -algorithm ED25519 -out ed.pem
openssl pkey -in ed.pem -pubout -out ed.pub
openssl pkeyutl -sign -rawin -inkey ed.pem -in doc.txt -out doc.sig
wc -c < doc.sig
openssl pkeyutl -verify -rawin -pubin -inkey ed.pub -in doc.txt -sigfile doc.sig
```

```text
      64
Signature Verified Successfully
```

Now change one character of the document and verify again. It fails, and the command exits with status 1:

```bash
printf 'release v1.2.3 sha256=abd' > doc2.txt
openssl pkeyutl -verify -rawin -pubin -inkey ed.pub -in doc2.txt -sigfile doc.sig; echo rc=$?
```

```text
Signature Verification Failure
rc=1
```

(OpenSSL also prints an internal error line before these two lines.) Ed25519 signing is deterministic, so signing the same file twice gives byte-identical signatures. ECDSA is not: two signatures over the same data with the same key differ, because each uses a fresh random value:

```bash
openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out ec.pem
openssl pkey -in ec.pem -pubout -out ec.pub
openssl dgst -sha256 -sign ec.pem -out e1.sig doc.txt
openssl dgst -sha256 -sign ec.pem -out e2.sig doc.txt
wc -c e1.sig e2.sig; cmp e1.sig e2.sig
openssl dgst -sha256 -verify ec.pub -signature e1.sig doc.txt
```

```text
      71 e1.sig
      72 e2.sig
e1.sig e2.sig differ: char 2, line 1
Verified OK
```

The two ECDSA signatures even differ in length (71 and 72 bytes) because DER encodes two big integers whose leading zero bytes vary. RSA signing with the modern PSS padding works the same way: `openssl dgst -sha256 -sign r.pem -sigopt rsa_padding_mode:pss -out r.sig doc.txt` produced a 256-byte signature that verified with `-verify` and the same `-sigopt`.

**What a certificate proves.** A public key alone says nothing about who owns it. An **X.509 certificate** is a signed statement: "this public key belongs to this name (for example `example.com`), valid between these dates, for these uses, and I, the issuer, vouch for it". The issuer's signature is the proof. When you verify a certificate you are checking a signature made by a CA (certificate authority) whose own key you already trust. The next group covers chains and validation in depth. What a certificate does **not** prove is that the site is honest: a phishing site can have a perfectly valid certificate for its own domain. It proves you are talking to the holder of that name.

**Real-world uses of signatures.** TLS (server proves it holds the key in the certificate), code signing, signed Git commits and tags, container image signing (Sigstore/cosign), software updates, JWT with RS256/ES256/EdDSA, DNSSEC, and passkeys (WebAuthn).

> **Pitfall:** Verify what you signed. A signature over a hash of "the amount" without the recipient, currency or a nonce can be replayed or reused in another context. Sign a well-defined, unambiguous encoding of everything that matters, and include context such as a purpose string and an expiry.

> **Tip:** For your own signing needs, default to Ed25519 unless a standard or a compliance rule says otherwise (browsers, JWT libraries and cloud KMS services also support ECDSA P-256 and RSA).

::: deeper
**ECDSA nonce failures.** Each ECDSA signature uses a secret random value `k`. If `k` repeats, or is predictable, or even slightly biased, the private key can be computed from the signatures. This broke the Sony PlayStation 3 code signing in 2010 (a constant `k`) and stole Bitcoin from wallets in 2013 when Android's random number generator was flawed (see the randomness topic). Ed25519 derives `k` from the private key and the message, which removes that risk, and RFC 6979 does the same for ECDSA.

**RSA padding.** RSA signatures use PKCS#1 v1.5 (deterministic, the older format, still common in certificates) or PSS (randomised, with a security proof). Use PSS for new designs where the protocol allows it.

**Verification must bind everything.** Attacks on signature use tend to be about *what is checked*, not the mathematics: accepting `alg: none` in JWTs, letting the attacker choose the algorithm (switching RS256 to HS256 and using the public key as the HMAC secret), trusting the key embedded in the message, or not checking that the signer is the *expected* signer. Always pin the expected algorithm and key.

**Malleability and multiple valid signatures.** Some schemes allow a second valid signature for the same message (ECDSA "s" values can be flipped). Do not use a signature as a unique identifier of a message.

**Post-quantum signatures.** ML-DSA (FIPS 204) signatures are around 2.4 to 4.6 KB and public keys around 1.3 to 2.6 KB, against 64 bytes for Ed25519. The post-quantum topic measures them.

> **Interview:** "What is the difference between signing and encrypting?" Encryption hides content from everyone except the key holder. A signature lets anyone check who produced the content and that it is unchanged. You sign with the private key and verify with the public key; you encrypt with the public key and decrypt with the private key. They use different algorithms and paddings.

> **Interview:** "A site has a valid certificate. Is it safe?" Valid means the name matches, the chain leads to a trusted CA, and the dates are right. It says nothing about the site's intent, so phishing domains routinely get valid certificates. Safety depends on the application, not on the certificate.
:::

::: check
?? What three guarantees does a valid digital signature give?
Authenticity (it was made by the holder of the private key), integrity (the message has not changed) and non-repudiation (the signer cannot credibly deny it, because only they had the private key).

?? Why are two ECDSA signatures over the same message different, and why does that matter?
Each uses a fresh random value `k`. That is safe only if `k` is never reused or predictable; a repeated or biased `k` reveals the private key. Ed25519 avoids this by deriving `k` deterministically.

?? What does a certificate prove, and what does it not?
It proves that a CA vouches that this public key belongs to this name, and the signature chain can be checked. It does not prove the site is trustworthy or honest.
:::

::: resources
- Video: [What are Digital Signatures? - Computerphile](https://www.youtube.com/watch?v=s22eJ1eVLTU) · signing, verifying and why the hash is signed
- Video: [Public Key Cryptography - Computerphile](https://www.youtube.com/watch?v=GSIDS_lvRv4) · the big picture of key pairs
- Article: [Cryptographic Right Answers: signatures (Latacora)](https://www.latacora.com/blog/2018/04/03/cryptographic-right-answers/) · why Ed25519 and what to avoid
- Spec: [RFC 8032: Edwards-curve Digital Signature Algorithm (EdDSA)](https://www.rfc-editor.org/rfc/rfc8032) · the Ed25519 specification
- Docs: [openssl-dgst manual](https://docs.openssl.org/master/man1/openssl-dgst/) · sign and verify with hashes from the command line
- Docs: [Sigstore: signing software artifacts](https://docs.sigstore.dev/) · modern keyless signing for containers and packages
- Book: [Crypto 101](https://www.crypto101.io/) · free; the signatures chapter
:::

### Randomness and key generation

::: plain
A safe combination lock is only safe if the combination is hard to guess. If you pick it by looking at the clock, or by using the birthdays of your family, a patient thief will try those first. Cryptography has the same weakness: the algorithms are public, so everything rests on keys being unpredictable. "Random enough for a game" is not random enough for a key.
:::

**The rule.** Every key, nonce, salt, token and session id must come from a **CSPRNG** (cryptographically secure pseudo-random number generator): a generator seeded with real unpredictability that an attacker cannot reconstruct from the outputs they have seen. Ordinary generators such as `random` in Python, `Math.random()` in JavaScript, `rand()` in C and `java.util.Random` are designed for speed and statistical spread, not secrecy.

**What to call in each language.**

| Language | Secure | Not secure for secrets |
|---|---|---|
| Python | `secrets`, `os.urandom` | `random` |
| JavaScript | `crypto.randomBytes`, `crypto.getRandomValues` | `Math.random()` |
| Java | `java.security.SecureRandom` | `java.util.Random` |
| Go | `crypto/rand` | `math/rand` |
| C / OS | `getrandom()`, `/dev/urandom` | `rand()`, `srand(time(0))` |
| Shell | `openssl rand -hex 32` | `$RANDOM` |

```python
import random, secrets
random.seed(1234); print([random.randrange(100) for _ in range(5)])
random.seed(1234); print([random.randrange(100) for _ in range(5)])
print(secrets.token_hex(16)); print(secrets.token_urlsafe(16))
```

```text
[99, 56, 14, 0, 11]
[99, 56, 14, 0, 11]
efdd995ddc4176b3a3fbfa1fb0e02e98
VlpJ53AJ2unQJqn4EdN4Zw
```

A seeded `random` produces the same sequence every time, by design. If the seed can be guessed (a timestamp, a process id), so can every "random" value. The `secrets` values change on every run, so yours will differ.

**Where the entropy comes from.** **Entropy** is a measure of unpredictability. Operating systems collect it from hardware events (timing jitter, interrupts, CPU hardware random instructions, a hardware RNG where present) into a pool and stretch it with a CSPRNG. Applications should simply ask the OS: `getrandom()` on Linux, `getentropy()` on macOS, `BCryptGenRandom` on Windows. You do not collect entropy yourself.

**Generating keys.** Use the tool's key generator (`openssl genpkey`, `ssh-keygen`, a KMS). Do not derive keys from a password with a fast hash, and do not write your own key generation from `random`. For a key from a human-typed password use a password-based KDF (see the passwords topic).

**A predictable generator can be cloned.** The Mersenne Twister behind Python's `random` has 624 words of internal state, and each output reveals 32 bits of it. An attacker who sees 624 consecutive 32-bit outputs can rebuild the state and predict every later value. This script does it against a generator I create myself (my own toy target), using only a handful of lines of bit-shifting:

```python
import random

def unshift_right(y, s):
    r = y
    for _ in range(32 // s + 1): r = y ^ (r >> s)
    return r
def unshift_left(y, s, m):
    r = y
    for _ in range(32 // s + 1): r = y ^ ((r << s) & m)
    return r & 0xffffffff
def untemper(y):
    y = unshift_right(y, 18); y = unshift_left(y, 15, 0xefc60000)
    y = unshift_left(y, 7, 0x9d2c5680); y = unshift_right(y, 11)
    return y

victim = random.Random()                       # seeded from the OS; we know nothing about it
seen = [victim.getrandbits(32) for _ in range(624)]
clone = random.Random()
clone.setstate((3, tuple(untemper(x) for x in seen) + (624,), None))
print("victim next :", [victim.getrandbits(32) for _ in range(3)])
print("attacker    :", [clone.getrandbits(32) for _ in range(3)])
```

```text
victim next : [3186110415, 1814681502, 2528211801]
attacker    : [3186110415, 1814681502, 2528211801]
```

The numbers change on every run, but the two lines always match. So a password-reset token, an API key or a session id made with `random` is predictable to anyone who can collect enough of them.

> **Pitfall:** Seeding with the time or a process id, generating tokens with `Math.random()`, or generating a key once at build time and shipping the same value in every device or container image. The secret is then shared by everyone who has the image.

> **Tip:** Token length guide: 16 random bytes (128 bits) is enough for unguessable ids and session tokens; use 32 bytes for keys. `secrets.token_urlsafe(32)` is a good default for API tokens.

::: deeper
**Famous failures.** These are worth knowing as interview stories, each with a lesson about entropy.

- **Debian OpenSSL (2006 to 2008, CVE-2008-0166).** A packaging change removed lines that mixed entropy into the generator, leaving the process id as almost the only variable input. Keys generated on affected Debian and Ubuntu systems came from a very small set, which attackers could enumerate. Every SSH, SSL and OpenVPN key made in that window had to be replaced.
- **Android SecureRandom (2013).** Google's security team found that apps using the Java Cryptography Architecture on Android might not get strong random values because the generator was not initialised properly. Bitcoin wallets that signed with ECDSA therefore reused a `k`, and the private keys could be computed. Google published an analysis in August 2013.
- **Dual_EC_DRBG.** A NIST-standardised generator built on elliptic curves, with constants that allowed whoever chose them to predict its output. It was withdrawn after the concerns became public, and it is the classic example of why unexplained constants in a standard are a risk.
- **Shared and weak keys at scale.** The "Mining your Ps and Qs" study scanned the internet and found many devices with identical or factorable keys, because headless embedded devices generated keys at first boot before the system had collected any entropy.

**Early boot and virtual machines.** A freshly booted VM or container, or a cloned VM image, may start with little unpredictability or with the *same* state as its siblings. Modern kernels block or reseed appropriately, and Linux 5.6 and later make `/dev/random` behave like `/dev/urandom` once the pool is initialised. Avoid baking seed files into images, and avoid generating long-lived keys in the first seconds of boot on minimal embedded systems.

**`/dev/random` vs `/dev/urandom`.** A myth says `/dev/urandom` is "less secure" because it does not block. Once the kernel generator is initialised at boot, `/dev/urandom` is the right interface and is what `getrandom()` uses. What matters is that you use the OS interface, not your own seed.

**Testing randomness.** Statistical test suites (Dieharder, NIST SP 800-22) catch bad generators but cannot prove a generator secure. A good-looking sequence from a predictable seed passes every test. Security comes from the design and the seeding, not from a test.

**Lava lamps and hardware RNGs.** Some companies mix physical sources (for example, cameras watching lava lamps) into their entropy pools. It is additional seed material on top of the OS generator, not a replacement for it.

> **Interview:** "Why not use `random` or `Math.random()` to generate tokens?" They are designed for speed and distribution, not secrecy. Their internal state can be recovered from outputs (Mersenne Twister needs 624 outputs) and their seeds are often guessable. Use the OS-backed CSPRNG: `secrets`, `crypto.randomBytes`, `SecureRandom`.

> **Interview:** "Name a famous cryptographic failure caused by bad randomness." Debian's OpenSSL bug (2008) reduced keys to a tiny predictable set; Android's SecureRandom flaw (2013) caused repeated ECDSA nonces and stolen Bitcoin; Sony's PS3 signing reused a constant ECDSA nonce and exposed the private key.
:::

::: check
?? What is a CSPRNG and where should an application get randomness?
A cryptographically secure pseudo-random number generator whose output cannot be predicted from earlier output, seeded with real entropy. Applications should call the operating system (`getrandom`, `/dev/urandom`) through a library such as `secrets`, `crypto.randomBytes` or `SecureRandom`.

?? Why is `random.seed(1234)` a bad idea for key generation?
The output is a fixed function of the seed, so anyone who can guess or brute-force the seed regenerates all "random" values. It makes the key space as small as the seed space.

?? A team bakes a generated SSH host key into a shared VM image. What is wrong?
Every VM created from the image has the same private key, so compromising one machine compromises the identity of all of them, and a man-in-the-middle can impersonate any of them. Generate host keys on first boot, per instance.
:::

::: resources
- Video: [True Random Numbers - Computerphile](https://www.youtube.com/watch?v=aEJB8IAMMpA) · where real randomness comes from
- Video: [The plain simple reality of Linux Kernel Entropy (Filippo Valsorda)](https://www.youtube.com/watch?v=0DV8WnqhH2Y) · how the kernel generator works and the myths about it
- Article: [Some SecureRandom Thoughts (Android Developers Blog)](https://android-developers.googleblog.com/2013/08/some-securerandom-thoughts.html) · the 2013 bug behind stolen Bitcoin
- Article: [Debian wiki: weak keys from the OpenSSL bug](https://wiki.debian.org/SSLkeys) · what happened in 2008 and how to check keys
- Article: [Randomness 101: LavaRand in production (Cloudflare)](https://blog.cloudflare.com/randomness-101-lavarand-in-production/) · how a large company seeds its generators
- Docs: [Python secrets module](https://docs.python.org/3/library/secrets.html) · tokens, passwords and the right defaults
- Book: [Crypto 101](https://www.crypto101.io/) · free; the chapter on random number generators
:::

## Putting it together

The primitives become useful when they are combined. Certificates combine signatures and naming into a web of trust. TLS combines key exchange, certificates, AEAD encryption and a key schedule into a protocol your browser runs thousands of times a day. Passwords and secrets raise the practical question of where a key or a credential is stored, and who can read it. Finally, post-quantum cryptography shows that even the building blocks have a shelf life.

As you read, keep asking two questions about every piece: what does it prove, and who has to be trusted for that proof to mean anything? Most real-world cryptographic failures are not broken mathematics. They are wrong answers to those two questions.

### PKI and X.509: certificate authorities, chains, revocation and Certificate Transparency

::: plain
Think of a passport. You trust a passport not because you know the holder but because you trust the government that issued it, and because it is hard to forge. A certificate authority (CA) is the passport office of the internet. Your device ships with a list of passport offices it trusts. Some offices issue through regional branches (intermediates), and every passport can be cancelled if it is stolen (revocation). Certificate Transparency adds a public register of every passport ever issued, so a rogue office cannot quietly print one for your name.
:::

**Why PKI exists.** Public-key cryptography tells you that a message was signed by *some key*. **PKI** (public key infrastructure) answers "whose key is it?" by having a **certificate authority** (CA) sign a certificate that binds a name to a public key. You then need to trust only a small set of CAs rather than every website.

**What is inside an X.509 certificate.** The standard is X.509, profiled for the web in RFC 5280. The fields that matter:

| Field | Meaning |
|---|---|
| Subject | Who the certificate is for. For websites the real name check uses the SAN, not this field. |
| Subject Alternative Name (SAN) | The list of DNS names (or IPs) the certificate is valid for, including wildcards such as `*.example.com`. |
| Issuer | The CA that signed it. |
| Validity | `notBefore` and `notAfter` dates. |
| Public key | The key being certified (algorithm and size). |
| Basic Constraints | `CA:TRUE` for CA certificates, `CA:FALSE` for a normal (leaf or end-entity) certificate. |
| Key Usage / Extended Key Usage | What the key may be used for, for example `serverAuth` or `clientAuth`. |
| Authority Information Access, CRL Distribution Points | Where to fetch the issuer certificate, and where to check revocation. |
| SCTs | Proofs that the certificate was logged in Certificate Transparency logs. |

**Build a tiny PKI yourself.** Making a CA with `openssl` takes four commands and shows every field. This creates a throwaway root CA, a server key with a certificate signing request (CSR), and a certificate for `app.lab.test` signed by the root (`.test` is a reserved name that never exists on the real internet):

```bash
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout ca.key -out ca.crt \
  -days 30 -subj "/CN=Demo Lab Root CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout web.key -out web.csr -subj "/CN=app.lab.test"
cat > ext.cnf <<'EOT'
basicConstraints=CA:FALSE
keyUsage=critical,digitalSignature
extendedKeyUsage=serverAuth
subjectAltName=DNS:app.lab.test,DNS:www.lab.test
EOT
openssl x509 -req -in web.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out web.crt -days 7 -extfile ext.cnf
openssl x509 -in web.crt -noout -text
```

The output (shortened to the parts that matter; the serial, dates and key bytes will differ on your machine):

```text
Certificate:
    Data:
        Version: 3 (0x2)
        Signature Algorithm: ecdsa-with-SHA256
        Issuer: CN=Demo Lab Root CA
        Validity
            Not Before: Jan  1 17:44:37 2027 GMT
            Not After : Jan  8 17:44:37 2027 GMT
        Subject: CN=app.lab.test
        Subject Public Key Info:
            Public Key Algorithm: id-ecPublicKey
                Public-Key: (256 bit field, 128 bit security level)
                NIST CURVE: P-256
        X509v3 extensions:
            X509v3 Basic Constraints: 
                CA:FALSE
            X509v3 Key Usage: critical
                Digital Signature
            X509v3 Extended Key Usage: 
                TLS Web Server Authentication
            X509v3 Subject Alternative Name: 
                DNS:app.lab.test, DNS:www.lab.test
```

**Validating a chain.** `openssl verify` does what a client does: follow the issuer links to a trust anchor, check every signature and date, and (with `-verify_hostname`) check the name:

```bash
openssl verify -CAfile ca.crt web.crt
openssl verify -CAfile ca.crt -verify_hostname app.lab.test web.crt
openssl verify -CAfile ca.crt -verify_hostname evil.test web.crt
openssl verify web.crt
```

```text
web.crt: OK
web.crt: OK
CN=app.lab.test
error 62 at 0 depth lookup: hostname mismatch
error web.crt: verification failed
CN=app.lab.test
error 20 at 0 depth lookup: unable to get local issuer certificate
error web.crt: verification failed
```

The last command used the system trust store, which does not contain my demo CA, so validation fails with "unable to get local issuer certificate". That one line is the most common certificate error in real life. (Note: the certificate from `openssl x509 -req` has no authority/subject key identifier extensions unless you add them; production CAs include them to make chain building reliable.)

**The real chain of a public site.** A server normally sends its leaf certificate plus the intermediate certificate(s). The root is already in your trust store and is not needed on the wire. I asked `example.com` for its chain (a public test domain; what you see depends on the day, because the site rotates certificates and CAs):

```bash
echo | openssl s_client -connect example.com:443 -servername example.com -showcerts 2>/dev/null | grep -E "^ [0-9] s:|^   i:|^   v:"
```

```text
 0 s:CN=example.com
   i:C=US, O=SSL Corporation, CN=Cloudflare TLS Issuing ECC CA 3
   v:NotBefore: Nov 24 23:48:34 2026 GMT; NotAfter: Feb 22 23:53:08 2027 GMT
 1 s:C=US, O=SSL Corporation, CN=Cloudflare TLS Issuing ECC CA 3
   i:C=US, O=SSL Corporation, CN=SSL.com TLS Transit ECC CA R2
   v:NotBefore: May 29 19:49:45 2025 GMT; NotAfter: May 27 19:49:44 2035 GMT
 2 s:C=US, O=SSL Corporation, CN=SSL.com TLS Transit ECC CA R2
   i:C=US, O=SSL Corporation, CN=SSL.com TLS ECC Root CA 2022
   v:NotBefore: Oct 21 17:02:23 2022 GMT; NotAfter: Oct 17 17:02:22 2037 GMT
 3 s:C=US, O=SSL Corporation, CN=SSL.com TLS ECC Root CA 2022
   i:C=GB, ST=Greater Manchester, L=Salford, O=Comodo CA Limited, CN=AAA Certificate Services
   v:NotBefore: Aug  1 00:00:00 2025 GMT; NotAfter: Dec 31 23:59:59 2028 GMT
```

The leaf (depth 0) lasts only three months; the intermediates last years; the root is meant to last a decade or more and stays offline. Entry 3 is a *cross-signed* version of the SSL.com root, signed by an older, widely trusted root so that older devices still validate it. Clients build a path to *any* root they trust.

[[fig:crypto_chain]]

**Revocation: cancelling a certificate before it expires.** If a private key leaks you need to revoke. Two classic mechanisms exist. A **CRL** (certificate revocation list) is a signed list of revoked serial numbers that the client downloads. **OCSP** (Online Certificate Status Protocol) asks the CA about one certificate. Both have practical problems: CRLs get large, and OCSP leaks which sites you visit and fails open when the responder is slow. **OCSP stapling** lets the server fetch and attach a fresh signed OCSP answer. The industry is now moving to short-lived certificates and compact, browser-pushed revocation lists. For example, Let's Encrypt announced in December 2024 that it would end OCSP support in 2025 and provide revocation information through CRLs only. Short lifetimes are the strongest answer: a 47-day certificate is a leaked key that fixes itself quickly.

**Certificate Transparency (CT).** A CA can make a mistake or be compromised and issue a certificate for a domain it should not. **Certificate Transparency** (RFC 6962, and its successor RFC 9162) requires CAs to append every certificate to public, append-only logs built on Merkle trees. The log returns a signed **SCT** (Signed Certificate Timestamp), which is embedded in the certificate; browsers such as Chrome and Safari refuse certificates without valid SCTs. Domain owners watch the logs (for example, by searching at `crt.sh`) to spot certificates they did not request. Look at the SCT inside `example.com`'s leaf certificate:

```bash
openssl x509 -in leaf.pem -noout -text | grep -A7 "CT Precertificate"
```

```text
            CT Precertificate SCTs: 
                Signed Certificate Timestamp:
                    Version   : v1 (0x0)
                    Log ID    : 46:A2:39:67:C6:0D:B6:46:87:C6:6F:3D:F9:99:94:76:
                                93:A6:A6:11:20:84:57:D5:55:E7:E3:D0:A1:D9:B6:46
                    Timestamp : Nov 24 23:58:35.393 2026 GMT
                    Extensions: none
                    Signature : ecdsa-with-SHA256
```

> **Pitfall:** Hostname checks use the SAN list. Old tools and docs talk about the "common name" (CN) and wildcards. Modern clients ignore the CN when a SAN is present. Also, `*.example.com` covers `a.example.com` but not `a.b.example.com` and not `example.com` itself.

> **Tip:** `openssl x509 -in cert.pem -noout -subject -issuer -dates -ext subjectAltName` is the quickest health check of any certificate. Add `-checkend 864000` to see whether it expires within 10 days (exit status 1 means yes).

::: deeper
**Trust stores.** Each platform (Apple, Microsoft, Mozilla, Google Chrome, Java, your Linux distribution) maintains its own root store and its own requirements. A CA that is removed from the stores is effectively dead: this has happened to CAs that issued fraudulent certificates or broke the rules. Enterprises also add their own roots (for internal CAs and TLS-inspecting proxies), which is legitimate but gives that root the power to impersonate any site to managed devices.

**The CA/Browser Forum Baseline Requirements** set the rules for publicly trusted certificates. Ballot SC-081v3 schedules a reduction of the maximum validity from 398 days to 47 days, in steps between March 2026 and March 2029. Let's Encrypt announced that its default profile will issue 64-day certificates from 10 February 2027 and 45-day certificates from 16 February 2028 (I read this on its December 2025 announcement). The practical message: automate renewal, because manual renewal will not survive this.

**Validation levels.** DV (domain validated) proves control of the domain, and is what Let's Encrypt issues. OV and EV include checks of the organisation, but browsers no longer display EV differently, so the security value is small. Use DV plus good automation.

**CAA records.** A DNS `CAA` record lets a domain owner list which CAs may issue for the domain (`example.com. CAA 0 issue "letsencrypt.org"`). CAs must check it before issuing. It is a cheap control against mis-issuance.

**Key usage and constraints.** A leaf certificate with `CA:FALSE` must not be usable as a CA. Name constraints let an enterprise CA be limited to its own domains. Chains that violate these constraints must be rejected; bugs in that checking have led to real vulnerabilities in libraries.

**Private CAs.** For internal services you can run your own CA (step-ca, HashiCorp Vault PKI, cloud private CA services, or `openssl` as above). Use an offline root, an online intermediate, short lifetimes and automation. Never reuse the root key on servers.

> **Interview:** "How does a browser decide to trust a certificate?" It builds a chain from the server's certificate through intermediates to a root in its trust store, verifying each signature, each validity period and the CA constraints; it checks that the name matches the SAN, that the key usage allows TLS server authentication, that the certificate was not revoked (or is short-lived), and (in major browsers) that it carries valid SCTs.

> **Interview:** "What is Certificate Transparency for?" To make mis-issuance detectable. Every certificate must be logged in public append-only logs, so domain owners and researchers can monitor for certificates they did not request. It does not prevent mis-issuance; it makes hiding it hard.
:::

::: check
?? Why does a server send intermediate certificates but not the root?
The client already has the root in its trust store; sending it adds nothing. The server must send the intermediates because the client usually does not have them, and without them it cannot build a path from the leaf to a trusted root.

?? You see "unable to get local issuer certificate". What does it mean and what do you check?
The client could not build a chain to a trusted root. Either the server did not send the intermediate certificate, or the issuing CA is not in the client's trust store (a private CA, or an old trust store). Check the chain with `openssl s_client -showcerts`, and supply the right CA with `-CAfile`.

?? What problem does Certificate Transparency solve?
A CA, or an attacker who compromises one, could issue a valid certificate for your domain without telling you. CT logs make every certificate public, so domain owners can detect unexpected ones.
:::

::: resources
- Video: [TLS Handshake Explained - Computerphile](https://www.youtube.com/watch?v=86cQJ0MMses) · where certificates fit in a real connection
- Video: [Tech Talk: What is Public Key Infrastructure (PKI)? (IBM Technology)](https://www.youtube.com/watch?v=0ctat6RBrFo) · CAs, chains and trust in nine minutes
- Video: [Everything you always wanted to know about Certificate Transparency (33c3)](https://www.youtube.com/watch?v=tJFfDOQT46k) · a full conference talk on the logs
- Article: [Certificate Transparency: how it works](https://certificate.transparency.dev/howctworks/) · logs, SCTs and monitors from the project site
- Article: [Ending OCSP Support in 2025 (Let's Encrypt)](https://letsencrypt.org/2024/12/05/ending-ocsp) · why revocation is moving to CRLs
- Spec: [RFC 5280: Internet X.509 PKI certificate and CRL profile](https://www.rfc-editor.org/rfc/rfc5280) · the reference for every field
- Lab: [crt.sh: certificate search](https://crt.sh/) · search the CT logs for any domain you own
:::

### The TLS 1.3 handshake, step by step

::: plain
Two people who have never met want to talk privately in a crowded room. First each whispers half of a secret recipe in the open, and, by a mathematical trick, both end up with the same private code. Then one of them shows an ID card signed by an authority you trust, and proves they own it by signing a fresh note. From then on they talk in code. TLS 1.3 does all of that in a single round trip.
:::

**What TLS is.** **TLS** (Transport Layer Security) gives a TCP connection three things: **confidentiality** (encryption), **integrity** (tampering is detected) and **authentication** (you know who the server is, and optionally the client). HTTPS is HTTP over TLS. TLS 1.3 is defined in RFC 8446 (2018). TLS 1.0 and 1.1 were formally deprecated by RFC 8996 in 2021, and TLS 1.2 remains in wide use.

**What changed in 1.3.** Older versions needed two round trips and supported many weak options. TLS 1.3 removed static RSA key exchange, CBC modes, RC4, SHA-1 and compression, and kept only AEAD ciphers and ephemeral (EC)DHE key exchange, so **every connection has forward secrecy**. Everything after the `ServerHello` is encrypted, including the certificate. Only five cipher suites remain, each naming just the AEAD cipher and the hash used for key derivation (for example `TLS_AES_256_GCM_SHA384`).

**The handshake, message by message.** Here is a real handshake between `openssl s_client` and an `openssl s_server` running on 127.0.0.1 with the demo certificate from the previous topic. Start the server in one terminal (bound to loopback only), connect from another with `-trace`:

```bash
openssl s_server -accept 127.0.0.1:18443 -cert web.crt -key web.key -www -quiet
echo | openssl s_client -connect 127.0.0.1:18443 -servername app.lab.test \
   -CAfile ca.crt -verify_hostname app.lab.test -trace
```

Filtering the trace down to the message types gives this sequence (direction first):

```text
Sent      ClientHello
Received  ServerHello
Received  ChangeCipherSpec               (legacy, ignored; kept for middlebox compatibility)
Received  EncryptedExtensions            (encrypted from here on)
Received  Certificate
Received  CertificateVerify
Received  Finished
Sent      ChangeCipherSpec
Sent      Finished
Sent      application data
```

[[fig:crypto_tls13]]

What each message does:

1. **ClientHello.** The client lists the TLS versions and cipher suites it supports, the **supported groups** (key exchange algorithms) and, crucially, sends a **key share**: its public key for a guessed group. It also sends the server name (SNI) so that a server hosting many sites picks the right certificate. In my trace the client offered two key shares, `X25519MLKEM768` (a hybrid, see the post-quantum topic) and `ecdh_x25519`.
2. **ServerHello.** The server picks the cipher suite and the group, and sends its own key share. Now both sides can compute the shared secret with (EC)DH and derive **handshake keys** using HKDF. In my run the server chose `TLS_AES_256_GCM_SHA384` and the group `X25519MLKEM768`.
3. **EncryptedExtensions.** Further parameters, now encrypted under the handshake keys.
4. **Certificate.** The server's chain (the leaf plus intermediates).
5. **CertificateVerify.** The server **signs a hash of the whole handshake so far** with the private key matching the certificate. This is the step that proves the server *holds* the key, and it ties the signature to this session so that it cannot be replayed. My trace showed `ecdsa_secp256r1_sha256` here.
6. **Finished.** A MAC over the entire handshake transcript, keyed from the handshake secret. It proves that nobody changed the handshake messages (including the cipher list, which blocks downgrade attacks).
7. **Client Finished**, then both sides switch to **application traffic keys** and the first HTTP request goes out. The client could send data right after its own Finished, so the first byte of application data flows after one round trip.

The certificate is then checked by the client exactly as in the PKI topic: chain to a trusted root, dates, name in SAN. Nothing in TLS trusts the certificate blindly; verification is a separate step of the handshake.

**What the keys are.** The key schedule chains HKDF-Extract and Expand steps: early secret, handshake secret (mixing in the DH result), then master secret, from which client and server **traffic keys** and IVs are derived separately. Each direction has its own key. Each TLS record is AEAD-encrypted, with a nonce built from a per-record counter, so nonces never repeat.

**Connect and look at the result** (the last lines of `openssl s_client` summarise the outcome):

```bash
echo | openssl s_client -connect 127.0.0.1:18443 -servername app.lab.test -CAfile ca.crt 2>&1 | grep -E "Protocol|Cipher is|Verification|Negotiated"
```

```text
Negotiated TLS1.3 group: X25519MLKEM768
Verification: OK
New, TLSv1.3, Cipher is TLS_AES_256_GCM_SHA384
Protocol: TLSv1.3
```

> **Pitfall:** "We have HTTPS" is not "the server is the right server". The TLS handshake proves the server holds the private key for a certificate that the client validated *for the name it asked for*. A client that disables validation (`curl -k`, `verify=False`) still encrypts, but to anyone who answers, including an attacker.

> **Tip:** Tools that show a TLS handshake without reading hex: `openssl s_client -trace`, `curl -v`, Wireshark (with the TLS 1.3 dissector), and the interactive walkthrough at tls13.xargs.org, which decodes every byte of a real handshake.

::: deeper
**Forward secrecy, concretely.** The client and server keys in the key exchange are ephemeral: generated for this connection and discarded. An attacker who records traffic today and steals the server's certificate key next year still cannot decrypt it, because the certificate key only *signed* the handshake and never encrypted the secret. TLS 1.2 with static RSA key exchange lacked this, which is why "harvest now, decrypt later" applied to it.

**Resumption and 0-RTT.** After a full handshake the server can send a **NewSessionTicket**, a blob that lets the client resume later with a pre-shared key and skip the certificate exchange. With resumption the client may also send **0-RTT early data** in its first flight, saving a round trip. The trade-off: early data is encrypted with a key derived from the ticket alone, so an attacker can **replay** the same first flight, and it has no forward secrecy. RFC 8446 says servers must treat 0-RTT as replayable, so it is safe only for idempotent requests (a `GET` that changes nothing). Many deployments leave it off or restrict it. My local handshake did not use it: `openssl s_client` reported `Early data was not sent`.

**Downgrade protection.** A TLS 1.3 server that is asked to negotiate TLS 1.2 writes a special value into the last bytes of its `ServerHello.random`. A client that supports 1.3 sees it and aborts, so an attacker cannot silently push both sides to an older version. To see the older version in action, forcing `-tls1_2` against the local server negotiated `TLSv1.2` with `ECDHE-ECDSA-AES256-GCM-SHA384`. Asking for TLS 1.1 fails before any byte is sent, because OpenSSL 4 has it disabled: the error is `no protocols available`.

**TLS 1.2 in one paragraph.** TLS 1.2 needs two round trips, sends the certificate in the clear, and lets the server choose among many suites, some weak. Its safe subset is ECDHE key exchange with AES-GCM or ChaCha20-Poly1305. If you must support it, use the Mozilla recommended configuration and disable the rest.

**Other details.** ALPN (Application-Layer Protocol Negotiation) in the ClientHello picks HTTP/2 or HTTP/3 inside the connection. HTTP/3 uses TLS 1.3 inside QUIC. The SNI is sent in clear today, so an observer still sees which site you are visiting; Encrypted ClientHello (ECH) hides it where deployed. My client reported `ECH: NOT CONFIGURED`.

> **Interview:** "Walk me through a TLS 1.3 handshake." The client sends ClientHello with supported suites and an ephemeral key share. The server replies with ServerHello (chosen suite and its own key share); both derive handshake keys via ECDHE and HKDF. The server then sends, encrypted, its certificate, a CertificateVerify signature over the transcript, and Finished. The client validates the chain and name, sends Finished, and both switch to traffic keys. One round trip, forward secret, with the certificate hidden from eavesdroppers.

> **Interview:** "Why is 0-RTT risky?" The early data can be replayed by an attacker because the server cannot tell a replay from a retransmission before the handshake completes, and it lacks forward secrecy. Use it only for idempotent, side-effect-free requests, or disable it.
:::

::: check
?? Which handshake message proves the server owns the private key for its certificate?
CertificateVerify: the server signs a hash of the handshake transcript with its private key. The client verifies the signature with the public key from the certificate.

?? Why does TLS 1.3 always have forward secrecy?
It permits only ephemeral (EC)DHE key exchange. The session keys come from fresh key shares that are discarded, and the long-term certificate key is used only to sign, so stealing it later cannot decrypt recorded sessions.

?? What is the risk of 0-RTT early data?
It can be replayed by an attacker, so a request that changes state (payment, order) might run twice, and early data has no forward secrecy. Restrict it to idempotent requests or turn it off.
:::

::: resources
- Video: [TLS Handshake Explained - Computerphile](https://www.youtube.com/watch?v=86cQJ0MMses) · key exchange, certificates and keys in a real connection
- Video: [TLS 1.3 - What Changes? What stays the same? (Practical Networking)](https://www.youtube.com/watch?v=0ylxXrN1yHs) · short comparison with TLS 1.2
- Article: [The Illustrated TLS 1.3 Connection](https://tls13.xargs.org/) · every byte of a real handshake, decoded and explained
- Article: [A detailed look at RFC 8446 (TLS 1.3) (Cloudflare)](https://blog.cloudflare.com/rfc-8446-aka-tls-1-3/) · what improved and why
- Spec: [RFC 8446: The Transport Layer Security (TLS) Protocol Version 1.3](https://www.rfc-editor.org/rfc/rfc8446) · the specification; section 2 is a readable overview
- Spec: [RFC 8996: Deprecating TLS 1.0 and TLS 1.1](https://www.rfc-editor.org/rfc/rfc8996) · what was retired and why
- Docs: [openssl-s_client manual](https://docs.openssl.org/master/man1/openssl-s_client/) · every option for testing a server
:::

### Using TLS in practice: certificates, Let's Encrypt, mTLS and pinning

::: plain
Running TLS day to day is like running a building's access system. You need valid passes for every door (certificates), someone renewing them before they expire (automation), sometimes a rule that staff must show a badge too, not just visitors (mutual TLS), and, for the most sensitive doors, a rule that only one specific guard's handwriting is accepted (pinning). Most outages come from forgotten renewals, not clever attacks.
:::

**Getting a certificate.** For a public site the normal route is **ACME** (Automatic Certificate Management Environment, RFC 8555), the protocol used by **Let's Encrypt**, a free, non-profit CA, and by many others. Your ACME client (`certbot`, `acme.sh`, Caddy, Traefik, cert-manager in Kubernetes) proves that you control a domain and receives a certificate. Two common challenges:

- **HTTP-01:** the CA fetches a token from `http://yourdomain/.well-known/acme-challenge/...`. Simple, but needs port 80 reachable and cannot issue wildcards.
- **DNS-01:** you publish a `_acme-challenge` TXT record. Works for wildcards and for servers that are not publicly reachable, but needs DNS API credentials.

Typical commands (shown, not run here, because they need a public domain and the network changes would affect a real CA):

```bash
# certbot with a web server plugin
sudo certbot --nginx -d example.org -d www.example.org
# check renewal works without issuing
sudo certbot renew --dry-run
```

**Automate renewal.** Certificates are short-lived on purpose. Let's Encrypt issues 90-day certificates today and has announced shorter defaults (64 days from February 2027 and 45 days from 2028, as its December 2025 post describes), while the CA/Browser Forum is cutting the maximum for all public CAs towards 47 days. The practical rules: renew automatically, monitor the expiry date from the *outside* (what the client sees, not what is in a file), alert well before expiry, and use ACME Renewal Information (ARI) where your client supports it so that CA-driven early renewals are picked up.

**Monitoring expiry.** `openssl x509 -checkend` returns non-zero if the certificate expires within N seconds, which makes a one-line check. I ran it against my demo certificate, which lives for 7 days:

```bash
openssl x509 -in web.crt -noout -checkend 86400;  echo rc=$?     # expires within 1 day?
openssl x509 -in web.crt -noout -checkend 864000; echo rc=$?     # expires within 10 days?
```

```text
Certificate will not expire
rc=0
Certificate will expire
rc=1
```

**Debugging handshake errors.** Most TLS errors fall into a few families. You can reproduce each one locally with the demo CA and `openssl s_server` on 127.0.0.1, using `openssl s_client` and `curl`:

| Symptom | Meaning | Usual fix |
|---|---|---|
| `unable to get local issuer certificate` (`curl: (60)`) | Chain does not reach a trusted root | Server must send intermediates; or add the private CA to the trust store |
| `hostname mismatch` | Name not in the SAN list | Reissue with the right names, or use the right hostname |
| `certificate has expired` | Date outside validity | Renew; check the system clock as well |
| `no protocols available` / `protocol version` alert | Client and server share no TLS version | Enable TLS 1.2 or 1.3 on the older side |
| `handshake failure` alert | No common cipher suite or signature algorithm | Align cipher lists |
| `certificate required` (alert 116) | Server demands a client certificate | Provide one (mTLS) |

Here is the same local server, seen through each of the first three:

```bash
# server with the demo certificate
openssl s_server -accept 127.0.0.1:18443 -cert web.crt -key web.key -www -quiet &

echo | openssl s_client -connect 127.0.0.1:18443 -servername app.lab.test                        # no CA given
echo | openssl s_client -connect 127.0.0.1:18443 -servername app.lab.test -CAfile ca.crt -verify_hostname evil.test
curl -sS --cacert ca.crt --resolve app.lab.test:18443:127.0.0.1 https://app.lab.test:18443/ -o /dev/null -w "%{http_code}\n"
```

```text
Verify return code: 21 (unable to verify the first certificate)
Verify return code: 62 (hostname mismatch)
200
```

`--resolve` makes `curl` connect to 127.0.0.1 while presenting the name `app.lab.test`, which is how you test name checking without touching DNS. For an expired certificate (I issued one with a `-not_after` in December 2026 and served it on another local port) the outputs were `Verify return code: 10 (certificate has expired)` from `s_client` and `curl: (60) SSL certificate problem: certificate has expired`. Stop your test servers when finished (`kill %1`).

> **Pitfall:** Fixing a certificate error with `curl -k`, `verify=False`, `NODE_TLS_REJECT_UNAUTHORIZED=0` or `InsecureSkipVerify: true` removes the authentication half of TLS. Point the client at the right CA file instead (`--cacert`, `REQUESTS_CA_BUNDLE`, `SSL_CERT_FILE`).

**Mutual TLS (mTLS).** In ordinary TLS only the server is authenticated. In **mTLS** the server also requests a **client certificate**, validates it against a CA it trusts, and learns the client's identity from it. It is used between microservices (often issued automatically by a service mesh or SPIFFE/SPIRE), for machine-to-machine APIs, and for zero-trust networks. Create a client certificate from the demo CA and require it:

```bash
printf 'extendedKeyUsage=clientAuth\nbasicConstraints=CA:FALSE\n' > cext.cnf
openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -keyout cli.key -out cli.csr -subj "/CN=billing-service"
openssl x509 -req -in cli.csr -CA ca.crt -CAkey ca.key -CAcreateserial -out cli.crt -days 7 -extfile cext.cnf
openssl s_server -accept 127.0.0.1:18444 -cert web.crt -key web.key -CAfile ca.crt -Verify 1 -www -quiet &
```

```bash
# without a client certificate:
echo | openssl s_client -connect 127.0.0.1:18444 -servername app.lab.test -CAfile ca.crt -tls1_3 2>&1 | grep alert
# with one:
printf 'GET / HTTP/1.0\r\n\r\n' | openssl s_client -connect 127.0.0.1:18444 -servername app.lab.test -CAfile ca.crt -cert cli.crt -key cli.key -quiet | head -2
```

```text
...error:0A00045C:SSL routines:ssl3_read_bytes:tlsv13 alert certificate required:ssl/record/rec_layer_s3.c:921:SSL alert number 116
HTTP/1.0 200 ok
Content-type: text/html
```

Without the certificate the server ends the connection with alert 116 (`certificate required`). With it, the request succeeds and the server knows the caller is `billing-service`.

**Pinning.** **Pinning** means a client accepts only a specific certificate or public key for a host, not just any certificate from a trusted CA. It defends against a mis-issued certificate from a CA in the trust store. The safest pin is a hash of the certificate's public key (SPKI), which survives renewal if you keep the same key:

```bash
openssl x509 -in web.crt -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | openssl base64
```

```text
5yy+DH36sFYuu3jbq+HXR/+5OtODcJnQD30pXXdXTEE=
```

> **Pitfall:** Pinning causes outages when certificates rotate and the pin is not updated. Browsers removed the HTTP Public Key Pinning header for exactly that reason, and pinning to a public CA's leaf certificate is discouraged. Pin only in mobile or internal clients you control, always with a backup pin and a tested update path, and prefer Certificate Transparency monitoring plus CAA records for websites.

::: deeper
**Server configuration.** Use the Mozilla SSL Configuration Generator for your web server or load balancer. Its "intermediate" profile allows TLS 1.2 and 1.3 with ECDHE and AEAD suites only. Turn on HSTS (`Strict-Transport-Security`) once HTTPS works, so browsers refuse to downgrade to HTTP. Serve the full chain (leaf plus intermediates) from the server; most "works in my browser, fails in curl" problems are a missing intermediate that the browser fetched on its own via the AIA extension.

**Where TLS terminates.** Many deployments end TLS at a load balancer or reverse proxy, then talk plain HTTP or re-encrypt to the backend. On Google Cloud, the external HTTPS load balancer terminates TLS with Google-managed or your own certificates, and the hop from the load balancer to the backend is a separate connection that you choose to encrypt or not. Decide deliberately which hops are plaintext and what can read them.

**Short-lived certificates and ACME profiles.** Let's Encrypt offers opt-in profiles: `tlsserver` (45-day certificates) since May 2026 and `shortlived` (6-day certificates). The shorter the lifetime, the less you depend on revocation, but the more your automation and monitoring must be reliable.

**Certificate and key file formats.** PEM is base64 text between `-----BEGIN ...-----` lines (most common on Linux). DER is the raw binary form. PKCS#12 (`.p12`, `.pfx`) bundles a key and its chain under a password. Convert with `openssl x509 -outform DER` and `openssl pkcs12`. A missing newline or a chain in the wrong order (leaf first, then intermediate) is a common cause of "invalid certificate" errors.

**Testing from outside.** `openssl s_client -connect host:443 -servername host` (always send `-servername`, or you may get a default certificate), `curl -v https://host`, and Qualys SSL Labs for a full public report. Never point scanners at hosts you do not own or have permission to test.

> **Interview:** "How would you set up TLS for a new service and keep it from expiring?" Get a certificate through ACME (Let's Encrypt or a cloud-managed certificate), serve the full chain with TLS 1.2 and 1.3 only, and automate issuance and renewal (certbot, cert-manager or the load balancer's managed certificates). Monitor expiry from outside and alert well before the deadline, and turn on HSTS after testing.

> **Interview:** "What is mTLS and where would you use it?" Both sides present certificates and validate each other. It authenticates clients strongly without passwords or tokens, so it suits service-to-service calls, internal APIs and zero-trust setups. The cost is issuing, distributing and rotating client certificates, which a service mesh or internal CA automates.
:::

::: check
?? A request works in a browser but `curl` says "unable to get local issuer certificate". What is the likely cause?
The server is not sending its intermediate certificate. The browser fills the gap by downloading it from the AIA URL or from cache, while `curl` relies on the chain the server sends. Configure the server to send the full chain.

?? What is the difference between TLS and mTLS?
In TLS only the server proves its identity with a certificate. In mTLS the client also presents a certificate that the server validates, so both ends are authenticated.

?? Why is pinning risky, and what makes it safer?
If the pinned certificate or key changes without the client being updated, every connection fails. It is safer to pin a public key hash (so renewal with the same key works), include a backup pin, and only pin in clients you control and can update.
:::

::: resources
- Video: [Let's Encrypt Explained: Free SSL (That DevOps Guy)](https://www.youtube.com/watch?v=jrR_WfgmWEw) · how issuance and renewal work in practice
- Video: [TLS/SSL Certificate Pinning Explained (Hussein Nasser)](https://www.youtube.com/watch?v=3coPpYJgFro) · what pinning is and why it breaks
- Video: [What is mTLS? (F5 DevCentral)](https://www.youtube.com/watch?v=RZt9xdVh9Qk) · two-minute overview of mutual TLS
- Article: [How Let's Encrypt works](https://letsencrypt.org/how-it-works/) · ACME challenges explained simply
- Article: [Decreasing certificate lifetimes to 45 days (Let's Encrypt)](https://letsencrypt.org/2025/12/02/from-90-to-45) · the timeline and what to change in your automation
- Docs: [Mozilla SSL Configuration Generator](https://ssl-config.mozilla.org/) · copy-paste secure server configs
- Spec: [RFC 8555: Automatic Certificate Management Environment (ACME)](https://www.rfc-editor.org/rfc/rfc8555) · the protocol behind certbot
:::

### Passwords: salting, bcrypt, scrypt, Argon2 and credential storage

::: plain
A hotel that keeps a master list of every guest's room key code is a gift to burglars. A better hotel stores only a scrambled form of each code and re-scrambles whatever you type to compare. If a thief steals the list, they still have to guess codes one at a time, and the scrambling is deliberately slow so each guess costs time. Password storage works the same way: never keep the password, keep a slow, salted fingerprint of it.
:::

**The threat.** Databases leak. When they do, the password column decides whether the breach stays a breach or becomes a wave of account takeovers on other sites (people reuse passwords). Your design goal is: *if an attacker steals the table, recovering each password should be as expensive as possible.* This is **offline guessing**: the attacker tries candidate passwords on their own hardware with no rate limit.

**Why fast hashes are wrong.** SHA-256 is built to be fast. On one CPU core of my Mac, Python's `hashlib` checks about three million SHA-256 guesses per second, and a GPU can do billions per second. Most passwords come from a small space (common words, names with digits, leaked lists), so they fall quickly. Encryption is also wrong: it can be reversed, and the key becomes a single point of failure. The job needs a **slow, salted, one-way function**.

**Salt.** A **salt** is a random value, unique per password and stored next to the hash. It means two users with the same password get different stored values, and it makes precomputed tables (rainbow tables) useless, because the attacker would need a separate table per salt. It does not slow down guessing a single target; that is the job of the work factor. A salt is not secret.

**Work factor and memory hardness.** The hash should take tens to hundreds of milliseconds on your server: unnoticeable for one login, ruinous for billions of guesses. Modern algorithms also need a lot of memory, which blunts GPUs and custom chips.

| Algorithm | Notes | Recommended starting point (OWASP Password Storage Cheat Sheet) |
|---|---|---|
| **Argon2id** | Winner of the 2015 Password Hashing Competition, RFC 9106. Memory-hard, with a tunable time cost, memory and parallelism. First choice for new systems. | at least 19 MiB of memory, 2 iterations, 1 degree of parallelism |
| **scrypt** | Memory-hard, in many standard libraries (RFC 7914). | N=2^17 (128 MiB), r=8, p=1 (or one of the listed lower-memory trade-offs) |
| **bcrypt** | Old (1999), CPU-hard only, very widely supported. Ignores input past 72 bytes. | work factor 10 or more, and limit passwords to 72 bytes |
| **PBKDF2** | Only CPU-hard; use where FIPS compliance is required. | 600,000 iterations with HMAC-SHA-256 |

(Those numbers are from the OWASP cheat sheet I read while writing this, and they change; always check the current page.)

**See the whole story in one script.** It measures the fast hash, cracks a tiny stolen table of unsalted hashes with a wordlist, then builds a proper salted scrypt scheme with `hashlib.scrypt` from the standard library:

```python
import hashlib, os, time, hmac

# 1. A fast hash is cheap to guess against
pw = b"correct horse battery staple"
t = time.perf_counter()
for _ in range(1_000_000):
    hashlib.sha256(pw).digest()
rate = 1_000_000 / (time.perf_counter() - t)
print(f"SHA-256: about {rate:,.0f} guesses per second on one CPU core")

# 2. A tiny "stolen database" of unsalted SHA-256 hashes, cracked with a wordlist in a blink
users = {"asha": hashlib.sha256(b"sunshine1").hexdigest(),
         "ben":  hashlib.sha256(b"sunshine1").hexdigest(),     # same password, same hash: visible
         "chen": hashlib.sha256(b"Tr0ub4dor&3").hexdigest()}
wordlist = [b"password", b"123456", b"sunshine1", b"qwerty", b"letmein"]
lookup = {hashlib.sha256(w).hexdigest(): w for w in wordlist}
for name, h in users.items():
    print(f"{name:5} -> {lookup.get(h, b'(not in wordlist)').decode()}")

# 3. A salted, slow hash: scrypt with a random salt per user
def hash_password(password: bytes) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password, salt=salt, n=2**15, r=8, p=1, maxmem=64*1024*1024, dklen=32)
    return f"scrypt$15$8$1${salt.hex()}${dk.hex()}"

def verify_password(password: bytes, stored: str) -> bool:
    _, logn, r, p, salt, dk = stored.split("$")
    cand = hashlib.scrypt(password, salt=bytes.fromhex(salt), n=2**int(logn), r=int(r), p=int(p),
                          maxmem=64*1024*1024, dklen=32)
    return hmac.compare_digest(cand.hex(), dk)

h1, h2 = hash_password(b"sunshine1"), hash_password(b"sunshine1")
print("same password, different stored values:", h1 != h2)
print("verify right:", verify_password(b"sunshine1", h1), " verify wrong:", verify_password(b"sunshine2", h1))
t = time.perf_counter(); verify_password(b"sunshine1", h1)
print(f"one scrypt check takes about {(time.perf_counter() - t) * 1000:.0f} ms")
```

```text
SHA-256: about 2,930,379 guesses per second on one CPU core
asha  -> sunshine1
ben   -> sunshine1
chen  -> (not in wordlist)
same password, different stored values: True
verify right: True  verify wrong: False
one scrypt check takes about 68 ms
```

About 2.9 million guesses a second against 15 per second: a slowdown of roughly 200,000 times per guess, on top of the salt. (The scrypt here uses N=2^15, below OWASP's first choice, to keep the demo light; your numbers will differ.) Notice how `asha` and `ben` are visibly identical in the unsalted table: the attacker cracks one and gets both.

**bcrypt and Argon2id from the command line.** macOS ships `htpasswd`, which can make bcrypt hashes (`$2y$` is a bcrypt variant; the `10` is the cost, and the hash contains the salt):

```bash
htpasswd -nbBC 10 user 'correct horse'
```

```text
user:$2y$10$JJQaT7UMbJoZS9qqZwkBb.wozW/..qgyvy7SwhKGFg6e.89Ai9H4W
```

Run it twice and you get different strings for the same password, because the salt is random and stored inside the string. bcrypt's 72-byte limit is real: I hashed a password of 72 letter `a` characters, then checked it against the same 72 characters followed by `DIFFERENT`, and `htpasswd -vb` answered `Password for user u correct.` Anything past byte 72 was ignored. A password with a different first character was rejected. The fix is to limit length, or pre-hash (for example with HMAC-SHA-256, then base64) before bcrypt, and to understand the consequences of the pre-hash.

OpenSSL 4 can compute Argon2id directly through the `kdf` command (Python's standard library does not have Argon2 yet, and neither `argon2-cffi` nor `bcrypt` is installed here, so I did not run those libraries). These parameters follow the OWASP minimum (19 MiB = 19456 KiB, 3 iterations here for the demo, 1 lane):

```bash
openssl kdf -keylen 16 -kdfopt pass:hunter2 -kdfopt salt:0123456789abcdef \
  -kdfopt iter:3 -kdfopt memcost:19456 -kdfopt lanes:1 -kdfopt threads:1 -binary ARGON2ID | xxd -p
```

```text
269c476d24b94a2ab434be9705df833b
```

Same inputs, same 16-byte output, every time, which is what a verifier needs. In real code call your language's library (`argon2-cffi` or `bcrypt` in Python, `argon2` or `bcryptjs` in Node, Spring Security's `PasswordEncoder` in Java), which generates the salt, and stores algorithm, parameters, salt and hash in one string (the "PHC string format", for example `$argon2id$v=19$m=19456,t=2,p=1$...`).

> **Pitfall:** Rolling your own scheme: `sha256(password + salt)`, `md5(md5(password))`, or "encrypt the password with AES". None of these is slow. Also logging: passwords appear in request logs, error reports and APM traces more often than in databases.

> **Tip:** Store the algorithm and its parameters with each hash. On login, if the stored parameters are weaker than today's policy, re-hash the password you just verified and save the stronger hash. That upgrades users gradually without forcing resets.

::: deeper
**Pepper.** A **pepper** is a secret value (not per user, not stored in the database) mixed into the hash, typically with HMAC, and kept in a KMS or secrets manager. If only the database leaks, the attacker cannot even start guessing. It adds defence in depth, but only if the pepper really is stored separately and you have a rotation plan.

**Beyond hashing.** Offline cracking is only one risk. Pair hashing with: rate limiting and lockouts on login, multi-factor authentication (or passkeys, which remove the shared secret altogether), breach-password checks (compare against known leaked passwords, for example via the k-anonymity range API of Have I Been Pwned), and length-over-complexity policies. NIST SP 800-63B recommends allowing long passphrases, checking against block lists, and not forcing periodic changes or composition rules. The next section covers authentication and identity.

**Timing and enumeration.** The login response should not reveal whether the username exists (same message, and comparable time; hash a dummy password for unknown users). Compare hashes in constant time.

**Hash parameters are capacity planning.** A cost that takes 100 ms on one core means 10 logins per second per core. Under a login flood, an expensive hash becomes a denial-of-service lever, so pair it with rate limiting and keep hashing off the request thread pool where possible.

**Migration from legacy hashes.** If you have MD5 or unsalted SHA-1 passwords, wrap them: compute `new_hash = argon2id(old_hash)` for everyone immediately, and re-hash with the plaintext at the next login. That protects the database at once without waiting for users.

**Adobe 2013.** A breach exposed about 150 million records where passwords were encrypted with 3DES in ECB mode with one key and included plaintext password hints. Identical passwords gave identical ciphertext, so people could be grouped and cracked using the hints. It combines three mistakes from this section: encryption instead of hashing, ECB, and one key for everything.

> **Interview:** "How should passwords be stored?" Never in plaintext or reversibly encrypted. Use a memory-hard, salted, slow password hash (Argon2id first; scrypt or bcrypt where Argon2 is not available; PBKDF2 for FIPS), with a unique random salt per password and parameters tuned to take roughly 100 ms or more per check, stored with the hash so they can be upgraded. Add rate limiting, MFA and breach-password checks.

> **Interview:** "Why is SHA-256 with a salt not good enough?" The salt defeats rainbow tables and hides duplicates, but SHA-256 is so fast that an attacker can still try billions of guesses per second per GPU against each hash. A password hash needs a work factor (and memory cost) that makes each guess expensive.
:::

::: check
?? What does a salt protect against, and what does it not?
It stops precomputed tables and hides that two users share a password, because each hash needs its own computation. It does not slow the guessing of one password; a work factor does that.

?? Why use Argon2id or scrypt rather than SHA-256 for passwords?
They are deliberately slow and memory-hard, so each guess costs the attacker time and RAM, which limits GPU and ASIC speed-ups. SHA-256 is designed to be fast, so billions of guesses per second are cheap.

?? A user's password is 100 characters long and you use bcrypt. What happens?
bcrypt only uses the first 72 bytes, so everything after is ignored and two passwords sharing those bytes verify as equal. Limit length to 72 bytes, or pre-hash carefully, or use Argon2id.
:::

::: resources
- Video: [How NOT to Store Passwords! - Computerphile](https://www.youtube.com/watch?v=8ZtInClXe1Q) · salts, slow hashes and why plaintext is a disaster
- Video: [Password Storage Tier List (Studying With Alex)](https://www.youtube.com/watch?v=qgpsIBLvrGY) · encryption, hashing, salting, bcrypt and beyond compared
- Article: [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · current recommended algorithms and parameters
- Article: [Have I Been Pwned: Pwned Passwords API](https://haveibeenpwned.com/API/v3#PwnedPasswords) · k-anonymity breach checks without sending the password
- Spec: [RFC 9106: Argon2](https://www.rfc-editor.org/rfc/rfc9106) · the algorithm, parameters and recommended settings
- Docs: [NIST SP 800-63B: Digital Identity Guidelines, authentication](https://pages.nist.gov/800-63-4/sp800-63b.html) · modern password policy guidance
- Docs: [Python hashlib: scrypt and pbkdf2_hmac](https://docs.python.org/3/library/hashlib.html) · the standard-library password hashes
:::

### Secrets and key management: KMS, HSMs, envelope encryption and rotation

::: plain
A bank does not give every teller a copy of the vault key. The vault key stays in the vault room, guards check who is asking, every entry is logged, and the teller gets only the small box they need for one job. Key management is that idea for software: the master keys stay in a protected service, applications ask it to do sensitive things, and every request is checked and written down.
:::

**The real problem.** Good algorithms do not help if the key is in the repository, in an environment variable printed in the CI logs, or on the same disk as the data it protects. The harder questions are: where does each key live, who and what can read it, how do you change it, and how do you know who used it?

**Secrets vs keys.** A **secret** is any value that grants access: passwords, API keys, tokens, private keys, connection strings. A **key** in the cryptographic sense is a secret used by an algorithm. Both need the same discipline: store them in a dedicated system, not in code.

**The secret-handling ladder (worst to best).**

1. In source code or a committed `.env` file. Once in git history, consider it public and rotate it.
2. In a plain environment variable or config file on the host. Better, but visible to anything that can read the process or the disk, and to crash reports and CI logs.
3. In a **secrets manager** (Google Secret Manager, AWS Secrets Manager, HashiCorp Vault, Azure Key Vault): encrypted at rest, access controlled by identity (IAM), audited, versioned, rotated.
4. **No long-lived secret at all**: workloads get short-lived credentials from their identity (Google Cloud service accounts with workload identity, AWS IAM roles, OIDC tokens in CI), so there is nothing to leak.

Prefer the bottom of the ladder. A database password that the application fetches at start-up from a secrets manager, using the identity of the service account it runs as, is far safer than one baked into an image.

**KMS: a service that holds your keys.** A **key management service** (Cloud KMS on Google Cloud, AWS KMS, Azure Key Vault) creates and stores **key-encryption keys** (KEKs) and performs cryptographic operations for you. Key points: the key material never leaves the service in plaintext; every use is authorised by IAM policy and written to an audit log; keys can be rotated and disabled; and destroying a key destroys access to everything encrypted under it.

**HSM: tamper-resistant hardware.** A **hardware security module** is a device (or a cloud service backed by one, for example Cloud HSM) that generates and uses keys inside a tamper-resistant boundary. Keys cannot be exported. HSMs are validated against the FIPS 140 standard, which some regulations require. For most teams a software-protected KMS key is enough; pick HSM-backed keys when compliance or your threat model demands it.

**Envelope encryption.** KMS services do not encrypt your gigabytes directly: they cap the request size, and sending all data over the network would be slow and costly. Instead you use **envelope encryption**:

1. Generate a fresh random **data encryption key** (DEK) locally for each object, file or record.
2. Encrypt the data with the DEK (AES-GCM).
3. Send the DEK to the KMS to be **wrapped** (encrypted) with the KEK. Store the wrapped DEK, the ciphertext and the KEK's id together.
4. To read: send the wrapped DEK to the KMS, which checks IAM, unwraps and returns the DEK; decrypt locally and discard the DEK.

[[fig:crypto_envelope]]

Here is a self-contained model of it in Node. The `kms` object stands in for the service: the calling code can wrap and unwrap, but the KEKs are never returned. The script also shows rotation:

```javascript
const c = require('crypto');
const seal = (key, pt, aad = '') => { const n = c.randomBytes(12), x = c.createCipheriv('aes-256-gcm', key, n); x.setAAD(Buffer.from(aad)); const ct = Buffer.concat([x.update(pt), x.final()]); return Buffer.concat([n, x.getAuthTag(), ct]); };
const open = (key, box, aad = '') => { const d = c.createDecipheriv('aes-256-gcm', key, box.subarray(0, 12)); d.setAAD(Buffer.from(aad)); d.setAuthTag(box.subarray(12, 28)); return Buffer.concat([d.update(box.subarray(28)), d.final()]); };

// The "KMS": holds key-encryption keys (KEKs). Callers never see them, only wrap/unwrap.
const kms = { v1: c.randomBytes(32), v2: c.randomBytes(32), current: 'v1' };
const wrap = dek => ({ kek: kms.current, blob: seal(kms[kms.current], dek, 'dek') });
const unwrap = w => open(kms[w.kek], w.blob, 'dek');

// Encrypt a record: fresh data key (DEK) per record, stored wrapped next to the ciphertext.
const dek = c.randomBytes(32);
const record = { wrapped: wrap(dek), data: seal(dek, Buffer.from('salary=52000'), 'rec-7') };
console.log('stored with record: kek id =', record.wrapped.kek, ', wrapped DEK =', record.wrapped.blob.length, 'bytes, data =', record.data.length, 'bytes');
console.log('read back:', open(unwrap(record.wrapped), record.data, 'rec-7').toString());

// Rotate the KEK: only the small wrapped DEK is re-wrapped. The data is not touched.
const before = record.data.toString('hex');
kms.current = 'v2';
record.wrapped = wrap(unwrap(record.wrapped));
console.log('after rotation: kek id =', record.wrapped.kek, ', data unchanged =', before === record.data.toString('hex'));
console.log('read back:', open(unwrap(record.wrapped), record.data, 'rec-7').toString());
delete kms.v1;   // retire the old KEK
console.log('old KEK retired, still readable:', open(unwrap(record.wrapped), record.data, 'rec-7').toString());
```

```text
stored with record: kek id = v1 , wrapped DEK = 60 bytes, data = 40 bytes
read back: salary=52000
after rotation: kek id = v2 , data unchanged = true
read back: salary=52000
old KEK retired, still readable: salary=52000
```

Why this design wins: the KMS only ever handles 32-byte keys; each record has its own DEK, so one leaked DEK exposes one record; rotation of the master key means re-wrapping small blobs, not re-encrypting terabytes; and revoking IAM access to the KEK instantly cuts off every reader.

> **Pitfall:** Giving the application broad permission on the KMS key (for example `encrypt` and `decrypt` on everything, to everyone). If the app is compromised, the attacker simply asks the KMS to decrypt. Scope keys by purpose, separate the roles that administer keys from the roles that use them, and alert on unusual decrypt volume in the audit log.

> **Tip:** On Google Cloud, most services encrypt data at rest by default with Google-managed keys. **CMEK** (customer-managed encryption keys) lets you control the KEK in Cloud KMS, including disabling it, for a service such as BigQuery, Cloud Storage or Cloud SQL. Use it when you need control, separation of duties or the ability to revoke, and remember that disabling a CMEK key makes the data unreadable.

::: deeper
**Rotation.** Rotate secrets on a schedule, and immediately after any suspected exposure or when someone with access leaves. Rotating a **KEK** in a KMS creates a new version; new wraps use the new version, and old versions stay available to unwrap existing blobs until you re-wrap and then disable the old one (as in the demo). Rotating a **DEK** means re-encrypting the data, which is the expensive case, so DEKs are usually per object, with new objects getting new DEKs. Rotating an **API key or password** needs both old and new to be valid for a short overlap, so clients can switch without downtime. Secrets managers can automate this for database credentials.

**Dynamic secrets.** HashiCorp Vault and cloud equivalents can mint a database user with a 1-hour lifetime for each requester, and revoke it automatically. Nothing long-lived exists to steal, and the audit log says exactly who held which credential.

**Vault seal and unseal.** A self-hosted secrets store such as Vault keeps its data encrypted under a master key, which is itself protected by being split among operators (Shamir's secret sharing) or by auto-unsealing through a cloud KMS. The ladder of keys protecting keys has to end somewhere: a root of trust in hardware, or people holding shares.

**Detecting secrets in code.** Run secret scanners in pre-commit hooks and CI (gitleaks, trufflehog, GitHub secret scanning), and block pushes that contain them. If a secret is pushed, rotating is mandatory: deleting the commit does not help, because clones, forks and caches exist.

**Kubernetes.** A Kubernetes `Secret` is only base64-encoded by default and is stored in etcd; enable encryption at rest with a KMS provider, restrict RBAC on secrets, and prefer an external secrets operator or a CSI driver that reads from a secrets manager.

**Data engineering angle.** Pipelines hold many credentials: warehouse logins, Kafka keys, cloud tokens in Airflow connections. Use workload identity instead of downloaded JSON key files (a service account key file is a long-lived secret that works from anywhere), keep Airflow connections in a secrets backend, mask secrets in logs, and use column-level or field-level encryption (with per-tenant DEKs) for sensitive columns.

> **Interview:** "What is envelope encryption and why use it?" Data is encrypted with a per-object data key (DEK), and the DEK is encrypted ("wrapped") by a key-encryption key held in a KMS. It avoids sending bulk data to the KMS, limits the damage of a leaked DEK, makes rotation cheap (re-wrap the DEKs), and centralises access control and auditing on the KEK.

> **Interview:** "A secret was committed to a public repo. What do you do?" Treat it as compromised: revoke or rotate it immediately, check logs for use by anyone else, then remove it from the code and history (which alone is not enough), and add secret scanning to prevent a repeat.
:::

::: check
?? Why not encrypt large files directly with a KMS key?
KMS APIs limit the payload size and every call crosses the network, so it would be slow and expensive. Envelope encryption encrypts the data locally with a data key and uses the KMS only to wrap that small key.

?? What is the difference between a KMS and an HSM?
A KMS is a managed service for creating keys, controlling their use through IAM and auditing it. An HSM is tamper-resistant hardware that holds keys inside a boundary and never exports them. Cloud KMS services can be backed by HSMs.

?? How do you rotate the key-encryption key without re-encrypting all your data?
Create a new KEK version, unwrap each stored DEK with the old version and re-wrap it with the new one. The data ciphertext is untouched. When no wrapped DEK references the old version, disable it.
:::

::: resources
- Video: [Encryption with Cloud KMS Keys (Google Cloud Tech)](https://www.youtube.com/watch?v=WKZC93y-aWI) · how Cloud KMS keys protect data on Google Cloud
- Video: [What are hardware security modules (HSM) and how they work (LearnCantrill)](https://www.youtube.com/watch?v=szagwwSLbXo) · HSM basics in six minutes
- Video: [HashiCorp Vault Tutorial for Beginners (TechWorld with Nana)](https://www.youtube.com/watch?v=klyAhaklGNU) · secrets engines, policies and dynamic secrets
- Article: [Envelope encryption (Google Cloud KMS docs)](https://cloud.google.com/kms/docs/envelope-encryption) · the DEK and KEK pattern as Google implements it
- Article: [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) · lifecycle, rotation and what to avoid
- Docs: [Secret Manager overview (Google Cloud)](https://cloud.google.com/secret-manager/docs/overview) · versions, IAM access and rotation
- Docs: [OWASP Key Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html) · generating, storing and retiring keys
:::

### Modern and post-quantum cryptography

::: plain
Today's locks on the internet are safe because the puzzle behind them is too hard for any computer we have. A large enough quantum computer would solve exactly those puzzles quickly, like a master key for a whole family of locks. Nobody has one yet, but criminals can record scrambled traffic now and open it years later. So the industry is swapping in new locks that quantum computers are not known to beat, and doing it gradually so that nothing breaks.
:::

**The threat in one paragraph.** A sufficiently large, error-corrected quantum computer running **Shor's algorithm** could break RSA, finite-field Diffie-Hellman and elliptic-curve cryptography (ECDH, ECDSA, Ed25519). **Grover's algorithm** speeds up brute-force search only quadratically, so symmetric keys and hashes are weakened, not broken: AES-256 and SHA-256 remain comfortable, and AES-128 is still considered adequate by many bodies, while some guidance prefers 256-bit keys for long-term secrets. Nobody can say exactly when such a machine will exist. The urgent part is **harvest now, decrypt later**: an attacker who records encrypted traffic today can decrypt it when the machine arrives. That matters for data that must stay secret for many years.

**What has been standardised.** NIST ran a multi-year public competition and published the first three post-quantum standards on 13 August 2024:

| Standard | Algorithm (original name) | Purpose |
|---|---|---|
| FIPS 203 | **ML-KEM** (Kyber) | Key encapsulation: agree a shared secret |
| FIPS 204 | **ML-DSA** (Dilithium) | Digital signatures |
| FIPS 205 | **SLH-DSA** (SPHINCS+) | Hash-based signatures, a conservative backup |

NIST also selected the Falcon signature scheme (to become a further standard) and, in March 2025, the HQC key-encapsulation scheme as a backup to ML-KEM; those standards were still in progress on the NIST project page when I checked. ML-KEM and ML-DSA are based on lattice problems, for which no efficient quantum algorithm is known.

**A KEM instead of Diffie-Hellman.** A **key encapsulation mechanism** works like this: the receiver publishes a public key; the sender runs *encapsulate* on it to produce a random shared secret plus a **ciphertext** for the receiver; the receiver runs *decapsulate* on the ciphertext to get the same secret. It plays the same role as key exchange. OpenSSL 4 supports ML-KEM and ML-DSA natively, so you can try them:

```bash
openssl genpkey -algorithm ML-KEM-768 -out kem.pem
openssl pkey -in kem.pem -pubout -out kem.pub
openssl pkey -in kem.pub -pubin -outform DER | wc -c
openssl pkeyutl -encap -pubin -inkey kem.pub -out ct.bin -secret ss_sender.bin
openssl pkeyutl -decap -inkey kem.pem -in ct.bin -secret ss_receiver.bin
wc -c < ct.bin; wc -c < ss_sender.bin
cmp ss_sender.bin ss_receiver.bin && echo "shared secrets match"
```

```text
    1206
    1088
      32
shared secrets match
```

Both sides now hold the same 32-byte secret (ready to feed into HKDF, as in the hybrid topic). The cost is size: the public key (DER) is 1,206 bytes and the ciphertext 1,088 bytes, against 44 bytes for an X25519 public key. Signatures are larger still:

```bash
openssl genpkey -algorithm ML-DSA-65 -out dsa.pem
openssl pkey -in dsa.pem -pubout -out dsa.pub
printf 'release v1.2.3' > m.txt
openssl pkey -in dsa.pub -pubin -outform DER | wc -c
openssl pkeyutl -sign -rawin -inkey dsa.pem -in m.txt -out m.sig; wc -c < m.sig
openssl pkeyutl -verify -rawin -pubin -inkey dsa.pub -in m.txt -sigfile m.sig
```

```text
    1974
    3309
Signature Verified Successfully
```

| | Public key (DER) | Signature or ciphertext |
|---|---|---|
| Ed25519 | 44 bytes | 64 bytes |
| ML-DSA-65 | 1,974 bytes | 3,309 bytes |
| X25519 | 44 bytes | (key share 32 bytes) |
| ML-KEM-768 | 1,206 bytes | 1,088 bytes |

**What is happening in real TLS today.** Because key exchange is what protects recorded traffic, key exchange is being upgraded first, using **hybrids** that combine a classical and a post-quantum algorithm so that the connection is safe if either is broken. The `X25519MLKEM768` group (X25519 plus ML-KEM-768) was in the handshake traces earlier in this section: both my local OpenSSL 4 server and `example.com` negotiated it. In the ClientHello the key share for that group is over a kilobyte, which is why my ClientHello was 1,566 bytes long instead of a few hundred. One result is that some middleboxes with buggy size assumptions have needed fixes. To check what your own tools negotiate:

```bash
echo | openssl s_client -connect example.com:443 -servername example.com 2>&1 | grep -E "Negotiated|Protocol"
```

```text
Negotiated TLS1.3 group: X25519MLKEM768
Protocol: TLSv1.3
```

Signatures and certificates come second: the larger sizes hurt more there (a certificate chain carries several signatures and keys), and the work on post-quantum certificates, including designs with Merkle trees to keep them small, is still under way. Until then, CAs and browsers rely on classical signatures, which protect against active attackers *now*, while the hybrid key exchange protects recorded traffic.

**What to do now.**

1. **Inventory.** Find where you use public-key cryptography: TLS endpoints and libraries, VPNs, SSH, code signing, JWT signing, S3 or database client encryption, long-lived archives. This is sometimes called *cryptographic agility* planning.
2. **Upgrade libraries and endpoints** so that hybrid key exchange is on where it is available. Recent versions of OpenSSL, BoringSSL, Go, browsers and major CDNs and cloud load balancers support it; check your vendor's documentation for the exact versions.
3. **Prioritise long-lived secrets.** Data that must remain confidential for 10 or more years is the first candidate for protection.
4. **Keep symmetric choices strong** (AES-256, SHA-256 or better) and keep hash and key lengths configurable.
5. **Design for agility**: algorithm identifiers in your formats, no hard-coded primitives, a way to re-sign and re-encrypt.

> **Pitfall:** Rushing to swap in unreviewed post-quantum code. Use the library implementations of the NIST standards, and prefer hybrids for key exchange. Several candidate algorithms from the competition were broken by ordinary (classical) attacks late in the process, which is why the standards are combined with classical algorithms during the transition.

> **Tip:** "Post-quantum" does not mean "quantum": it is ordinary cryptography, running on ordinary computers, designed to resist quantum attacks. You do not need quantum hardware to use it.

::: deeper
**Quantum key distribution is not the same thing.** QKD uses physics to distribute keys over special links and is a niche technology. Post-quantum cryptography is a software upgrade of standard algorithms, and is where agencies (NIST, NSA, CISA, NCSC) direct organisations.

**Timelines.** Government guidance sets target dates for migrating national-security systems (the NSA's CNSA 2.0 suite and the NIST transition documents set milestones through the 2030s). I did not verify specific dates for this guide, so check NIST's post-quantum project page and your own regulator for the current schedule.

**Other families.** Hash-based signatures (SLH-DSA, and stateful schemes such as LMS and XMSS) rely only on hash security, so they are the most conservative choice, at the cost of large signatures. Code-based schemes (HQC, Classic McEliece) and isogeny-based proposals are other directions; an isogeny scheme, SIKE, was broken by a classical attack in 2022.

**Side effects on protocols.** Larger handshakes can exceed a single network packet, and can push QUIC and DTLS into extra round trips. Certificate sizes affect CDN bandwidth. Hardware security modules and smart cards need firmware updates to store and use the new keys.

**Other modern developments.** Besides post-quantum, trends to know: ChaCha20-Poly1305 and X25519 as defaults, Ed25519 in SSH, passkeys (WebAuthn, public-key login with no shared secret), Encrypted ClientHello, and libraries that remove choices (libsodium, Tink) so that developers cannot select a weak mode.

> **Interview:** "What does quantum computing break, and what does it not?" Shor's algorithm breaks the maths behind RSA, Diffie-Hellman and elliptic curves (so key exchange and signatures). It only weakens symmetric ciphers and hashes through Grover's algorithm, which halves effective key length, so AES-256 and SHA-256 remain fine. The urgent risk is harvest-now-decrypt-later for data recorded today.

> **Interview:** "What should a company do now?" Inventory where public-key cryptography is used, turn on hybrid post-quantum key exchange (for example X25519MLKEM768) where libraries and endpoints support it, prioritise data with a long secrecy lifetime, keep symmetric keys at 256 bits, and make systems crypto-agile so that algorithms can be replaced without redesign.
:::

::: check
?? What is "harvest now, decrypt later"?
An attacker records encrypted traffic today, cannot read it, and stores it until a quantum computer can break the key exchange. Data with a long secrecy lifetime is at risk now, even though the machine does not exist yet.

?? Why are hybrid key exchanges used in TLS?
They combine a classical algorithm (X25519) with a post-quantum one (ML-KEM-768), so the session is safe if either is broken. That protects against a flaw in the newer, less-tested algorithm as well as against a future quantum computer.

?? Does Shor's algorithm break AES-256?
No. Shor's algorithm targets factoring and discrete logarithms (RSA, DH, ECC). Grover's algorithm only gives a quadratic speed-up on brute-force search, so AES-256 keeps a large security margin.
:::

::: resources
- Video: [Post Quantum Cryptography - Computerphile](https://www.youtube.com/watch?v=_MoRcYLN-7U) · why current public-key methods are at risk and what replaces them
- Video: [Kyber (ML-KEM) Post-Quantum Cryptography Explained (Cryptography 101)](https://www.youtube.com/watch?v=G-A1d6P_1yo) · how a lattice-based KEM works
- Article: [The state of the post-quantum Internet (Cloudflare)](https://blog.cloudflare.com/pq-2025/) · adoption numbers and what is deployed
- Article: [NIST Post-Quantum Cryptography project](https://csrc.nist.gov/projects/post-quantum-cryptography) · the standards, drafts and the transition guidance
- Spec: [FIPS 203: Module-Lattice-Based Key-Encapsulation Mechanism Standard](https://csrc.nist.gov/pubs/fips/203/final) · the ML-KEM standard
- Spec: [FIPS 204: Module-Lattice-Based Digital Signature Standard](https://csrc.nist.gov/pubs/fips/204/final) · the ML-DSA standard
- Blog: [Cryptographic Right Answers, post-quantum edition (Latacora)](https://www.latacora.com/blog/2024/07/29/crypto-right-answers-pq/) · practical advice for engineers
:::

## Mistakes

Almost no system is broken by factoring a 2,048-bit number. Systems are broken because someone used ECB, reused a nonce, generated a key with `Math.random()`, committed a key to Git, or turned off certificate checking to make an error go away. This group collects those mistakes, shows a few of them failing on purpose, and ends with a hands-on lab that ties the whole section together.

### Common cryptography mistakes and how to avoid them

::: plain
Most house break-ins do not involve picking a clever lock. The door was left open, the key was under the mat, or the lock was a toy. Cryptography failures are the same: the strong lock (AES, TLS) was fine, but it was fitted wrongly, the key was somewhere silly, or someone built their own lock because they thought it would be easy.
:::

**The short list, with the fix for each.**

| Mistake | Why it hurts | Fix |
|---|---|---|
| Inventing your own algorithm or protocol | Unreviewed designs fail in ways the author cannot see | Use TLS, libsodium, Tink or a standard library |
| ECB mode | Equal blocks give equal ciphertext and patterns leak | AES-GCM or ChaCha20-Poly1305 |
| Encryption without authentication | Attackers can alter data undetected, or use padding oracles | AEAD modes only |
| Static or predictable IV or nonce | CBC leaks equal prefixes; CTR and GCM collapse completely | Fresh random IV for CBC; unique nonce for GCM |
| Weak randomness (`random`, timestamps) | Keys and tokens can be predicted | OS CSPRNG (`secrets`, `SecureRandom`) |
| Key in the repository, image or client app | Anyone with the code has the key | Secrets manager, workload identity, rotation |
| Same key for many purposes | A weakness in one use attacks all the others | Derive separate keys per purpose with HKDF |
| Fast hash for passwords (MD5, SHA-1, SHA-256) | Billions of guesses per second | Argon2id, scrypt or bcrypt with a salt |
| `hash(secret + message)` as a MAC | Length extension | HMAC |
| `==` to compare MACs, tokens, hashes | Timing leaks | Constant-time compare |
| Turning off certificate validation | Encryption to anyone, including an attacker | Fix the trust store or chain |
| Trusting the algorithm named in the message (JWT `alg`) | `alg: none` and key-confusion attacks | Pin the expected algorithm server-side |
| Old protocols and keys (SSL, TLS 1.0/1.1, RSA below 2,048 bits, SHA-1 signatures) | Known attacks | TLS 1.2+ (ideally 1.3), RSA 2,048+, SHA-256+ |
| Swallowing errors or leaking error detail | Error messages become oracles | Uniform failure, log internally |
| No plan for rotation or revocation | A leaked key is leaked forever | Short lifetimes, automated rotation |

**Three failures you can watch happen.**

*1. A static IV in CBC mode.* If the IV never changes, two messages that start the same produce the same first ciphertext block. An observer learns which messages share a prefix. I used a fixed demo key and IV (demo constants, never use fixed values like these) and encrypted three messages:

```bash
KEY=00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff
IV=000102030405060708090a0b0c0d0e0f
printf 'user=alice;role=viewer' > a.txt
printf 'user=alice;role=admin!' > b.txt
printf 'user=bobby;role=viewer' > c.txt
for f in a b c; do echo "$f: $(cat $f.txt)"; openssl enc -aes-256-cbc -K $KEY -iv $IV -in $f.txt | xxd -p -c 16; done
```

```text
a: user=alice;role=viewer
79b3221856418eb08f7eaac80398b20f
59b8d71ca07e59abbcf61cd6795959b4
b: user=alice;role=admin!
79b3221856418eb08f7eaac80398b20f
5d456e1996c67d9c190b0c85feb3403c
c: user=bobby;role=viewer
f5b0028782014178eee964875836215b
d8060824537389e8f45cc499393a627b
```

Messages `a` and `b` share the first 16 bytes (`user=alice;role=`), so their first ciphertext block is identical. The attacker sees who the same user is without the key. A fresh random IV for each message removes this.

*2. Encryption without authentication: a CBC bit flip.* This uses `openssl enc` with a passphrase (PBKDF2 key derivation with 600,000 iterations), which is fine for confidentiality but has no integrity check. I flipped one bit in the first ciphertext block and decrypted with the correct passphrase:

```bash
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass pass:demo-passphrase -in data.csv -out data.enc
python3 -c "b=bytearray(open('data.enc','rb').read()); b[20]^=1; open('data_bad.enc','wb').write(b)"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass pass:demo-passphrase -in data_bad.enc | xxd | head -3
```

```text
00000000: 83ec 537d 0427 c000 4e75 c029 e6b0 8880  ..S}.'..Nu.)....
00000010: 6e63 650a 3030 3031 2c32 3530 2e30 300a  nce.0001,250.00.
00000020: 3130 3032 2c39 392e 3130 0a              1002,99.10.
```

The first block is garbage, but the second block decrypted *without any error* and the attacker's single flipped bit changed the record `1001,250.00` to `0001,250.00`. The program reading this file would accept the change. With AES-GCM the whole decryption fails instead. (The same `openssl enc -d` with the *wrong* passphrase stops with `bad decrypt`, because the padding check usually fails, but that is luck, not authentication.)

*3. A secret in the repository.* Deleting a file in a later commit does not remove it from history. In a scratch repository I committed a `.env` containing AWS's documented example key, and a private key file, then removed them:

```bash
grep -rEn --exclude-dir=.git "AKIA[0-9A-Z]{16}|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----" .
git rm -q --cached .env deploy_key.pem && git commit -qm "remove secrets"
git log -p --all -S'AKIAIOSFODNN7EXAMPLE' --oneline | grep -E "^\+AWS"
```

```text
.env:1:AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
deploy_key.pem:1:-----BEGIN PRIVATE KEY-----
+AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE
```

The first command is a crude scanner that finds both files (real tools such as gitleaks and trufflehog have hundreds of patterns plus entropy checks). The last command shows the key is still in history after the "removal" commit. The only safe response to a committed secret is to **rotate it**.

> **Pitfall:** "We will secure it later." Hard-coded keys, disabled verification flags and debug bypasses have a way of reaching production. Put the check in CI (secret scanning, linting for `verify=False`) rather than relying on memory.

> **Tip:** Use a library that makes the safe choice the easy one. libsodium's `crypto_secretbox` and Google Tink's AEAD primitives pick the algorithm, generate nonces and authenticate by default; the Latacora "Cryptographic Right Answers" post lists a recommended choice for each job.

::: deeper
**Home-made crypto, in practice.** The classic signs: a "custom XOR cipher with a secret string", a "proprietary hash", a "scrambling function" in a legacy protocol, or a homemade token format with an ad hoc signature. They fall to basic analysis. Schneier's law says that anyone can design a cipher they cannot break themselves, and that says nothing about whether others can. Cryptopals (the challenges linked below) teaches this by having you break each of these mistakes yourself.

**Padding oracles and error messages.** If a service tells a client "padding invalid" versus "MAC invalid", or responds at measurably different speeds, the client can decrypt a message byte by byte by submitting modified ciphertexts. The cure is authenticated encryption checked *before* any decryption or parsing, and one uniform error. Moxie Marlinspike's "cryptographic doom principle" is the short version: if you have to perform any cryptographic operation before verifying the MAC on a message, it will lead to doom.

**Key reuse across contexts.** Using one RSA key for both signing and encryption, or one AES key for two protocols, creates cross-protocol attacks. Separate keys by purpose and derive sub-keys with a KDF that includes a context string (`HKDF(secret, info="billing-db v1")`).

**Downgrade and fallback.** Supporting "SSLv3 as a fallback" or accepting `alg` from the message lets an attacker force the weakest option (POODLE, JWT alg confusion). Remove old options; do not merely prefer the new ones.

**Algorithm confusion in JWT.** A library that accepts the `alg` header may be tricked into verifying an RS256 token using HS256 with the RSA *public* key as the HMAC secret, or accepting `none`. Configure the verifier with the one algorithm and key it expects.

**Time and ordering.** Tokens without expiry, signed messages without nonces, and certificates validated against a wrong system clock all fail in ways the crypto cannot prevent. Include timestamps and audiences in what you sign, and keep clocks synchronised.

**Compliance is not security.** FIPS 140 validation, PCI DSS and similar standards set useful minimums, but a checkbox "AES-256 encrypted" says nothing about where the key is or whether the mode is authenticated.

> **Interview:** "Name five common cryptography mistakes." Rolling your own algorithm; ECB or unauthenticated modes; reusing a nonce or using a fixed IV; weak randomness (`random`, timestamps); hard-coded keys or secrets in the repo; fast hashes for passwords; turning off certificate validation; accepting the algorithm named in the message. For each, state the fix: a vetted library with AEAD, a CSPRNG, a secrets manager, Argon2id, and a pinned algorithm.

> **Interview:** "A developer says 'our data is encrypted with AES-256, so it is secure'." Ask which mode, how nonces are generated, whether it is authenticated, where the key lives, who can use it, how it is rotated and whether use is logged. AES-256 in ECB with the key in the same bucket is not secure.
:::

::: check
?? Why does a fixed IV in CBC mode leak information?
Two messages that start with the same bytes produce the same first ciphertext block, so an observer can tell that they share a prefix (and can see repeated messages). A random IV per message hides this.

?? Committing a secret and then deleting the file: is the secret safe?
No. It remains in the Git history, and in clones, forks and caches. Treat it as compromised, rotate it, and add secret scanning to block future commits.

?? What is the single change that removes both the bit-flip attack and the padding-oracle attack on CBC?
Use authenticated encryption (AES-GCM or ChaCha20-Poly1305), which verifies the tag before returning any plaintext and rejects every modification.
:::

::: resources
- Video: [Malleable Encryption - Computerphile](https://www.youtube.com/watch?v=40xanXXsw24) · why unauthenticated encryption can be edited in transit
- Video: [Bank Encryption is Not Broken! - Computerphile](https://www.youtube.com/watch?v=1rQEGKjcVEM) · the real weaknesses are in the system, not the algorithm
- Video: [Cryptopals Guided Tour (NCC Group)](https://www.youtube.com/watch?v=fchWcCE1N7A) · walkthrough of one of the attack exercises
- Article: [The Cryptographic Doom Principle (Moxie Marlinspike)](https://moxie.org/2011/12/13/the-cryptographic-doom-principle.html) · why you verify the MAC first
- Article: [OWASP Cryptographic Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cryptographic_Storage_Cheat_Sheet.html) · what to use and what to avoid
- Lab: [Cryptopals: the matasano crypto challenges](https://cryptopals.com/) · learn by breaking the mistakes above, in your own code
- Docs: [Google Tink: safe cryptographic APIs](https://developers.google.com/tink) · a library designed to prevent these mistakes
:::

### Hands-on: encrypt, sign and verify with openssl and Python

::: plain
This is the workshop. You will take a small file through the same journey real systems use: fingerprint it, encrypt it, sign it, send a message to someone using only their public key, and watch each protection fail when an attacker meddles. Every step is a few lines, and every result is something you can check yourself.
:::

**Setup.** Make a scratch folder and a small data file. All keys here are throwaway, so delete the folder when you finish. Use OpenSSL 3 or later (`openssl version`); on a Mac the Homebrew `openssl` works, and the system `/usr/bin/openssl` may be LibreSSL with different options.

```bash
mkdir -p ~/crypto-lab && cd ~/crypto-lab
printf 'customer_id,balance\n1001,250.00\n1002,99.10\n' > data.csv
```

**Exercise 1: fingerprint and verify.** Record a SHA-256 digest, verify it, change a value, and verify again.

```bash
shasum -a 256 data.csv > data.csv.sha256
shasum -a 256 -c data.csv.sha256
printf 'customer_id,balance\n1001,950.00\n1002,99.10\n' > data.csv     # tamper
shasum -a 256 -c data.csv.sha256
```

```text
data.csv: OK
data.csv: FAILED
shasum: WARNING: 1 computed checksum did NOT match
```

Restore the original (`printf 'customer_id,balance\n1001,250.00\n1002,99.10\n' > data.csv`) before the next exercise. On Linux use `sha256sum` in place of `shasum -a 256`.

**Exercise 2: encrypt with a passphrase, then tamper.** `openssl enc` derives a key from the passphrase with PBKDF2 and a random salt (the file starts with the text `Salted__`). It provides confidentiality only.

```bash
openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass pass:demo-passphrase -in data.csv -out data.enc
xxd data.enc | head -1
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass pass:demo-passphrase -in data.enc
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass pass:wrong -in data.enc; echo rc=$?
```

```text
00000000: 5361 6c74 6564 5f5f f83e 0f4e b908 aa43  Salted__.>.N...C
customer_id,balance
1001,250.00
1002,99.10
bad decrypt
...:error:1C800064:Provider routines:ossl_cipher_unpadblock:bad decrypt:...
rc=1
```

(The salt bytes are random, so yours differ; the wrong-passphrase attempt also printed a few bytes of garbage, which I left out.) The previous topic showed how a flipped bit then passes unnoticed. That is why the next exercise adds a signature.

**Exercise 3: sign the ciphertext and detect tampering.** Create an Ed25519 key pair, sign `data.enc`, and verify the untouched and the modified file:

```bash
openssl genpkey -algorithm ED25519 -out sign.pem
openssl pkey -in sign.pem -pubout -out sign.pub
openssl pkeyutl -sign -rawin -inkey sign.pem -in data.enc -out data.enc.sig
wc -c < data.enc.sig
openssl pkeyutl -verify -rawin -pubin -inkey sign.pub -in data.enc -sigfile data.enc.sig
python3 -c "b=bytearray(open('data.enc','rb').read()); b[20]^=1; open('data_bad.enc','wb').write(b)"
openssl pkeyutl -verify -rawin -pubin -inkey sign.pub -in data_bad.enc -sigfile data.enc.sig
```

```text
      64
Signature Verified Successfully
Signature Verification Failure
```

The verifier rejects the file before decryption is ever attempted. Signing (or authenticating) the ciphertext first and only then decrypting is the safe order. In production you would use AES-GCM and get this in one step.

**Exercise 4: hybrid encryption to someone's public key.** This is the pattern from the public-key topic: an ephemeral X25519 key, an HKDF-derived key, and AES-256-GCM. Save as `hybrid.js` and run `node hybrid.js`:

```javascript
const c = require('crypto');
// Recipient has a long-term X25519 key pair (the public half is published).
const bob = c.generateKeyPairSync('x25519');

function encryptFor(pub, msg) {
  const eph = c.generateKeyPairSync('x25519');                      // fresh key for every message
  const shared = c.diffieHellman({ privateKey: eph.privateKey, publicKey: pub });
  const key = Buffer.from(c.hkdfSync('sha256', shared, Buffer.alloc(0), 'demo hybrid v1', 32));
  const nonce = c.randomBytes(12);
  const x = c.createCipheriv('aes-256-gcm', key, nonce);
  const ct = Buffer.concat([x.update(msg), x.final()]);
  return { eph: eph.publicKey.export({ type: 'spki', format: 'der' }), nonce, ct, tag: x.getAuthTag() };
}
function decryptWith(priv, m) {
  const pub = c.createPublicKey({ key: m.eph, type: 'spki', format: 'der' });
  const shared = c.diffieHellman({ privateKey: priv, publicKey: pub });
  const key = Buffer.from(c.hkdfSync('sha256', shared, Buffer.alloc(0), 'demo hybrid v1', 32));
  const d = c.createDecipheriv('aes-256-gcm', key, m.nonce);
  d.setAuthTag(m.tag);
  return Buffer.concat([d.update(m.ct), d.final()]).toString();
}
const box = encryptFor(bob.publicKey, Buffer.from('meet at noon'));
console.log('ephemeral public key (DER):', box.eph.length, 'bytes; ciphertext:', box.ct.length, 'bytes; tag:', box.tag.length, 'bytes');
console.log('decrypted:', decryptWith(bob.privateKey, box));
box.ct[0] ^= 1;
try { decryptWith(bob.privateKey, box); } catch (e) { console.log('tampered:', e.message); }
```

```text
ephemeral public key (DER): 44 bytes; ciphertext: 12 bytes; tag: 16 bytes
decrypted: meet at noon
tampered: Unsupported state or unable to authenticate data
```

Only the holder of Bob's private key can rebuild the shared secret, and the HKDF `info` string (`demo hybrid v1`) binds the derived key to this use. This is a cut-down version of what libraries such as HPKE (RFC 9180) and libsodium's sealed boxes provide; use those in real code.

**Exercise 5: a certificate authority and a TLS server.** Follow the commands in the PKI topic to create `ca.crt`, `web.key` and `web.crt`, then in one terminal run `openssl s_server -accept 127.0.0.1:18443 -cert web.crt -key web.key -www -quiet`, and in another:

1. `openssl s_client -connect 127.0.0.1:18443 -servername app.lab.test -CAfile ca.crt -verify_hostname app.lab.test` and find the lines `Verification: OK`, the cipher suite and the negotiated group.
2. Repeat with `-verify_hostname evil.test` and then without `-CAfile`. Explain each error.
3. Add `-tls1_2` and compare the protocol and cipher.
4. Restart the server with `-CAfile ca.crt -Verify 1` and connect with and without the client certificate from the TLS-in-practice topic.

Stop the server with `Ctrl+C` when you finish. Keep it bound to `127.0.0.1`.

**Exercise 6: store a password properly.** Run the script from the passwords topic. Then change `n=2**15` to `n=2**17` and observe the time per check. Which setting would you use on a login server that handles 50 logins per second on one core?

**Clean up.** `cd ~ && rm -rf ~/crypto-lab` removes every key and file from this lab. Never reuse any of these keys for something real.

> **Pitfall:** Passing passphrases on the command line (`-pass pass:...`) exposes them in the process list and shell history. It is fine for a lab; in real scripts use `-pass file:` or `-pass env:NAME`, or better, avoid passphrase-derived keys.

> **Tip:** For your own code, check your understanding by writing the same exercises with the high-level library of your language (Python `cryptography` with `AESGCM` and `Ed25519PrivateKey`, Go's `crypto/*` packages, or Java's `javax.crypto` with `AES/GCM/NoPadding`), and compare the results with the `openssl` output.

::: deeper
**Interoperability checks.** A good test of understanding is to produce the same artefact with two tools. An Ed25519 signature made by `openssl` can be verified by Node (`crypto.verify(null, data, publicKey, signature)`), and the `hmac` in the hashes topic matched between `openssl dgst -hmac` and Python's `hmac`. If two implementations disagree, the bug is usually an encoding detail (raw versus DER versus PEM, hex versus base64, line endings in the input).

**Formats you will trip over.** `-----BEGIN PRIVATE KEY-----` is PKCS#8, `-----BEGIN EC PRIVATE KEY-----` is the older SEC1 format, and `-----BEGIN PUBLIC KEY-----` is SubjectPublicKeyInfo. OpenSSL 3 and later writes PKCS#8 by default. Ed25519 and X25519 raw keys are 32 bytes; the 44-byte DER encodings in this section add a 12-byte prefix. Convert between them with `openssl pkey -outform DER` and slice the last 32 bytes when an API wants raw keys.

**Reproducibility.** Because keys, salts and nonces are random, your hex output will not match mine. Compare what *must* match: sizes, success and failure messages, and equality of the values the protocol says must be equal (both sides' shared secret, the two XORs in the nonce-reuse demo, the digest of the same input).

**Going further.** Work through Cryptopals set 1 and 2 (Python is fine), implement a toy Diffie-Hellman with small numbers and then break it by brute force, try the TLS 1.3 interactive walkthrough at tls13.xargs.org next to your own `openssl s_client -trace` output, and read a real certificate from a site you use with `openssl s_client -showcerts`.

> **Interview:** "How would you securely send a file to a colleague whose public key you have?" Generate a random data key, encrypt the file with AES-256-GCM, encrypt the data key to the colleague's public key (RSA-OAEP, or X25519 with HKDF as in Exercise 4), sign the result with your own private key, and send ciphertext, wrapped key and signature. Use a tool such as age or GPG in practice.

> **Interview:** "Why sign the ciphertext rather than only encrypt?" Encryption alone hides content but does not stop changes, and it does not say who sent the data. A signature (or an AEAD tag) is verified before decryption, so a modified message is rejected, and the signer's identity is established.
:::

::: check
?? In Exercise 3, why is it better to verify the signature before decrypting?
Decrypting attacker-modified data can leak information through error messages or timing, and can feed corrupted data to a parser. Verifying first rejects any modification before any processing.

?? In Exercise 4, why generate a new ephemeral key pair for every message?
It gives forward secrecy for that message (the ephemeral private key is discarded) and ensures each message gets a different derived key, so a nonce is never reused with the same key by accident.

?? Why do your outputs differ from the examples, and which values should still match?
Keys, salts, nonces and IVs are random. Sizes, success and failure messages, and values that must be equal by design (both sides' shared secret, the digest of the same input) should match.
:::

::: resources
- Video: [Cryptopals Set 1 walkthrough (Hilbert)](https://www.youtube.com/watch?v=zTq4iwpAGM8) · a long worked solution of the first challenge set
- Video: [Public Key Cryptography - Computerphile](https://www.youtube.com/watch?v=GSIDS_lvRv4) · revisit the key-pair idea before Exercise 4
- Article: [OpenSSL cookbook (Feisty Duck)](https://www.feistyduck.com/library/openssl-cookbook/online/) · free online guide to the `openssl` command line
- Article: [Cryptographic Right Answers (Latacora)](https://www.latacora.com/blog/2018/04/03/cryptographic-right-answers/) · which primitive for which job
- Docs: [Node.js crypto module](https://nodejs.org/api/crypto.html) · `createCipheriv`, `diffieHellman`, `hkdfSync` and signing
- Docs: [openssl manual pages](https://docs.openssl.org/master/man1/openssl/) · every subcommand used in this section
- Lab: [Cryptopals crypto challenges](https://cryptopals.com/) · the classic hands-on exercise set
:::

## Wrap-up

### Cheat sheet

| Task | What to use |
|---|---|
| Encrypt data | AES-256-GCM or ChaCha20-Poly1305, unique nonce per message, key from a KMS |
| Never use | ECB, unauthenticated CBC or CTR, a fixed IV, RC4, DES |
| Fingerprint a file | SHA-256 (`shasum -a 256`, `openssl dgst -sha256`); MD5 and SHA-1 only for non-security checksums |
| Prove a message came from a key holder (shared key) | HMAC-SHA-256 with constant-time comparison; never `hash(secret + msg)` |
| Agree a key with a stranger | X25519 (ECDHE), then HKDF to derive the key |
| Sign something | Ed25519 or ECDSA P-256; RSA-PSS if RSA is required |
| Encrypt to a public key | X25519 + HKDF + AEAD (HPKE) or RSA-OAEP; RSA only for small payloads |
| Random keys, tokens, salts | `secrets`, `crypto.randomBytes`, `SecureRandom`, `openssl rand`; never `random` or `Math.random` |
| Store passwords | Argon2id (19 MiB, 2 iterations, 1 lane minimum), or scrypt, bcrypt (cost 10+, 72-byte limit), PBKDF2 (600,000) |
| Read a certificate | `openssl x509 -in c.pem -noout -subject -issuer -dates -ext subjectAltName` |
| Check a chain | `openssl verify -CAfile ca.crt -verify_hostname name cert.pem` |
| Test a TLS server | `openssl s_client -connect host:443 -servername host` (add `-trace` for messages) |
| Expiry check | `openssl x509 -checkend 864000` (exit 1 means it expires within 10 days) |
| Certificate error "unable to get local issuer certificate" | Missing intermediate or untrusted CA: fix the chain or the trust store |
| TLS versions to allow | TLS 1.3 and 1.2 only (1.0 and 1.1 were deprecated by RFC 8996) |
| Big data with a KMS | Envelope encryption: data key per object, wrapped by a KEK |
| Secret leaked in Git | Rotate it; removal from history alone is not enough |
| Quantum readiness | Inventory, hybrid X25519MLKEM768 key exchange, AES-256, crypto-agility |
| Key exchange only? | It gives a secret, not identity: add signatures or certificates |

### Practice

::: try
**1. Spot the flaws.** A teammate proposes this design for a session cookie: `cookie = base64(username + ":" + expiry) + "." + sha256(SECRET + username + ":" + expiry)`, compared with `==`. The cookie value is then "encrypted" with AES-CBC and a fixed IV for "extra security". List every weakness and give the corrected design.
:::

?? Answer to 1
Problems: (1) `sha256(SECRET + data)` is a home-made MAC vulnerable to length extension; use HMAC-SHA-256. (2) Comparing with `==` leaks timing; use a constant-time compare. (3) AES-CBC with a fixed IV leaks equal prefixes and, being unauthenticated, is malleable; use an AEAD such as AES-GCM with a fresh nonce (which also removes the need for the separate MAC), or simply sign with HMAC and skip the encryption if the contents are not secret. (4) Separate keys per purpose, derived from one master with HKDF. (5) Put an expiry and a random session id in the signed data, and keep server-side revocation. Best option: an opaque random session id from a CSPRNG stored server-side, and no crypto in the cookie at all.

::: try
**2. Nonce reuse, for real.** Write a Python script that encrypts two different messages with AES-256-CTR (use `openssl enc` via `subprocess`, or Node) under the same key and IV, XORs the two ciphertexts, and uses a known plaintext for message 1 to recover message 2 without the key. Then explain why AES-GCM with the same mistake is even worse.
:::

?? A solution to 2

```python
import os, subprocess

def ctr(key_hex, iv_hex, data):
    return subprocess.run(["openssl", "enc", "-aes-256-ctr", "-K", key_hex, "-iv", iv_hex],
                          input=data, capture_output=True, check=True).stdout

key, iv = os.urandom(32).hex(), os.urandom(16).hex()
p1, p2 = b"pay alice 100 GBP", b"pay mallo 999 GBP"
c1, c2 = ctr(key, iv, p1), ctr(key, iv, p2)
xor = lambda a, b: bytes(x ^ y for x, y in zip(a, b))
print(xor(xor(c1, c2), p1))
# Output:
# b'pay mallo 999 GBP'
```

The keystream is identical for both messages, so `c1 XOR c2 = p1 XOR p2`, and knowing `p1` reveals `p2`. With GCM the same nonce reuse also lets an attacker recover the authentication subkey and forge valid tags, so integrity is lost too, not only confidentiality.

::: try
**3. Verify a supplied chain (typical interview task).** You are given `leaf.pem`, `intermediate.pem` and `root.pem` for `shop.example.com` and told "the site's certificate is invalid". Write the commands to establish whether the chain is complete, whether the name matches, and whether the certificate is within its dates, and say what each failure would look like.
:::

?? A solution to 3

```bash
# names, issuer, dates
openssl x509 -in leaf.pem -noout -subject -issuer -dates -ext subjectAltName
# dates only: exit status 1 means it expires within the next 0 seconds (already expired or expiring)
openssl x509 -in leaf.pem -noout -checkend 0
# full validation of the chain and the name
openssl verify -CAfile root.pem -untrusted intermediate.pem -verify_hostname shop.example.com leaf.pem
# what the live server actually sends
openssl s_client -connect shop.example.com:443 -servername shop.example.com -showcerts </dev/null
```

`-untrusted` supplies intermediates that are not trust anchors. Typical failures: `hostname mismatch` (the SAN list lacks the name), `certificate has expired` (dates), `unable to get local issuer certificate` (the intermediate is missing or the root is not the right one). Compare the chain the server *sends* with what you supplied, because a server that omits the intermediate works in browsers that fetch it via AIA but fails for `curl` and API clients. Only test hosts you own or are authorised to test.

::: try
**4. Design task: encrypting sensitive columns.** A BigQuery-based pipeline must protect a `national_id` column. Design the scheme: which keys, where they live, how encryption and decryption happen, how you rotate, and who can read the data.
:::

?? A solution to 4
Use envelope encryption with Cloud KMS. Keep a key-encryption key (CMEK) per environment or per tenant in Cloud KMS, with IAM roles that separate key administrators from key users and audit logs turned on. The pipeline generates or fetches a data key (per table, partition or tenant), encrypts `national_id` with AES-GCM using the row or column identifier as associated data, and stores the ciphertext (with nonce and a key version id). The wrapped data key is stored beside the data. Only a small service account can call `decrypt` on the KEK; analysts read ciphertext or a tokenised value and a separate service reveals plaintext for approved cases. Rotate the KEK on a schedule by re-wrapping data keys, and rotate data keys by re-encrypting only when the policy requires it. If you only need equality joins, use deterministic encryption or a keyed HMAC token, and accept that it reveals equal values. Alert on unusual decrypt volume.

::: try
**5. Password storage review.** Given a table of `md5(password)` hashes for 2 million users, describe an immediate mitigation and a full migration plan without forcing every user to reset their password.
:::

?? A solution to 5
Immediately wrap: for every stored row compute `argon2id(salt, md5_hash)` and store the algorithm tag, so a database leak is no longer a raw MD5 leak. At each successful login, verify through the wrapper, then compute `argon2id(salt, password)` from the plaintext just supplied and replace the record. Accounts that do not log in within a set period are expired and require a reset. Add rate limiting, breach-password checks and MFA, and make sure passwords never appear in logs. Tag every stored hash with its algorithm and parameters so that future upgrades are as simple.

### What comes next

You now have the toolkit: symmetric AEAD encryption, hashes and HMAC, key exchange, signatures, certificates and PKI, the TLS 1.3 handshake, password and secret storage, and a view of the post-quantum transition, plus a list of the mistakes that break real systems. The next section, **Authentication, authorisation and identity**, builds on all of it: passwords and multi-factor login use the hashing and randomness you just met, tokens such as JWTs rely on HMAC and signatures, OAuth 2.0 and OpenID Connect ride on TLS, and cloud IAM decides what each verified identity may do. The question moves from "can I keep this data secret and unchanged" to "who is asking, and what are they allowed to do".
