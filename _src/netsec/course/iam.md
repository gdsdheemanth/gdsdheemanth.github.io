This section is about the two questions every secured system asks: **who are you?** (authentication) and **what may you do?** (authorisation). It is written for a working data engineer who has used logins, API keys, service accounts and cloud roles for years but never had to explain how they actually work. It assumes the previous sections: you know what HTTP and TLS do on the wire, and from the cryptography section you know what a hash, a signature, a key pair and a MAC are. Nothing here needs more than that.

**What you will be able to do afterwards**

- Explain how passwords should be stored, why a second factor helps, and why passkeys (WebAuthn) resist phishing when codes and push prompts do not.
- Describe what a session cookie is, set its flags correctly, and spot session fixation.
- Read a JSON Web Token (JWT), verify one safely, and name the classic mistakes (`alg: none`, key confusion, missing `aud` and `exp` checks, no revocation plan).
- Walk through the OAuth 2.0 authorisation code flow with PKCE, the client credentials flow, and say what OpenID Connect adds on top.
- Explain SAML single sign-on and recognise when you will still meet it.
- Choose between ACL, RBAC, ABAC and relationship-based models, and read a policy written for OPA or Cedar.
- Describe how Kerberos and Active Directory give single sign-on inside a company, and the attacks aimed at them.
- Explain zero trust and BeyondCorp in concrete terms, design least-privilege Google Cloud IAM with service accounts and workload identity, and handle service secrets with short-lived credentials.

**The big picture.** Every access decision has the same shape. A **principal** (a person, a service, a job) presents a **credential** (something it knows, has or is). The system **authenticates** it, which means it decides the principal is who it claims to be. Then the system **authorises** the request: given this principal, this **action** and this **resource**, plus some context such as time and device, is it allowed? Authentication produces an *identity*; authorisation consumes it. Almost all real failures come from mixing these up: a system that checks *that you are logged in* but not *that this record is yours* is authenticated and still broken. Tokens (cookies, JWTs, OAuth access tokens, Kerberos tickets) are just the way an identity decision is carried from one request to the next without asking for the password again. Keep this shape in your head and each topic below becomes a variation on it.

Each topic follows the usual order: plain words, explanation, Go deeper, Check yourself, and resources to learn more.

> **Tip:** Every demo in this section runs on your own machine with Python 3 and `curl`, bound to `127.0.0.1`, with throwaway secrets generated for the demo. Where a command needs a real cloud account, a directory server or a tool that is not installed here, the text says it was not run.

## Authentication

Authentication is the first half of the story: proving who is asking. This group goes from the oldest credential (a password) to the newest (a passkey), then to the ways a proved identity is carried around: session cookies, signed tokens (JWT), the OAuth 2.0 and OpenID Connect family used by "Sign in with Google", and the older SAML standard that many companies still use for single sign-on.

A useful way to read the group: each technique exists because the one before it had a weakness. Passwords are guessable and phishable, so we add factors. Logging in on every request is impractical, so we add sessions. Sessions need server memory, so we add self-contained tokens. Tokens handed to other applications need limits, so we add OAuth. Several applications sharing one login need a standard, so we add OpenID Connect and SAML.

[[fig:iam_flow]]

### Passwords, MFA, passkeys and WebAuthn

::: plain
A password is a shared secret: you and the website both know it, so anyone who learns it from either side can pretend to be you. Multi-factor authentication (MFA) is like a bank asking for your card *and* your PIN: a thief needs two different things. A passkey goes further. It is like a lock that only opens for a key that has never left your pocket and that refuses to work in a fake shop, because the key checks the shop's address before it turns.
:::

**Three kinds of factor.** A **factor** is a category of evidence. *Something you know* (password, PIN), *something you have* (a phone, a hardware key) and *something you are* (fingerprint, face). MFA means two or more *different* categories; two passwords are still one factor.

**Storing passwords.** A site must never store the password itself. It stores the output of a **password hash**: a deliberately slow, salted one-way function. A **salt** is a random value stored next to the hash, unique per user, so that two users with the same password get different hashes and one precomputed table cannot crack everyone. Slow matters because an attacker who steals the table tries guesses offline, and the cost per guess is the defence. This script (run on the author's Mac) compares a fast hash with `scrypt`, a memory-hard password hash in Python's standard library:

```python
import hashlib, os, hmac, time
pw = b"correct horse battery staple"
t = time.perf_counter()
for _ in range(100000): hashlib.sha256(pw).digest()
fast = (time.perf_counter() - t) / 100000
salt = os.urandom(16)
t = time.perf_counter()
h = hashlib.scrypt(pw, salt=salt, n=2**15, r=8, p=1, maxmem=64*1024*1024, dklen=32)
slow = time.perf_counter() - t
print(f"sha256: {fast*1e6:.2f} microseconds per guess")
print(f"scrypt (N=2^15, r=8, p=1): {slow*1000:.0f} ms per guess")
h2 = hashlib.scrypt(pw, salt=os.urandom(16), n=2**15, r=8, p=1, maxmem=64*1024*1024, dklen=32)
print("same password, different salt, same hash?", h == h2)
print("verify:", hmac.compare_digest(h, hashlib.scrypt(pw, salt=salt, n=2**15, r=8, p=1, maxmem=64*1024*1024, dklen=32)))
# Output (timings vary by machine):
# sha256: 0.33 microseconds per guess
# scrypt (N=2^15, r=8, p=1): 69 ms per guess
# same password, different salt, same hash? False
# verify: True
```

On this machine one SHA-256 costs about a third of a microsecond and one scrypt guess about 69 ms, roughly five orders of magnitude more per guess. Those scrypt parameters are only a demo: the OWASP Password Storage Cheat Sheet (recalled from memory, not re-read here; check the page) lists **Argon2id** as the first choice, then scrypt (it suggests N=2^17, r=8, p=1), bcrypt and PBKDF2, each with minimum settings that change over time. In production use a maintained library rather than your own glue, and re-check the current numbers when you deploy.

**What to ask of users.** NIST's digital identity guidelines (SP 800-63B) moved away from the old folklore: prefer long passphrases over complexity rules, do not force periodic changes without evidence of compromise, and check new passwords against lists of breached passwords. The Have I Been Pwned "Pwned Passwords" service supports that check without sending the password (it uses a k-anonymity lookup on the first five characters of a hash).

**One-time codes (TOTP).** Authenticator apps implement TOTP, RFC 6238, built on HOTP (RFC 4226). The server and the app share a secret once (usually through a QR code). Every 30 seconds both compute `HMAC(secret, floor(time / 30))`, truncate it and show six digits. This is a complete implementation, checked against the test vectors in the RFCs:

```python
import hmac, hashlib, struct
def hotp(key, counter, digits=6, algo=hashlib.sha1):
    d = hmac.new(key, struct.pack(">Q", counter), algo).digest()
    o = d[-1] & 0x0F
    code = (struct.unpack(">I", d[o:o+4])[0] & 0x7FFFFFFF) % (10**digits)
    return str(code).zfill(digits)
def totp(key, t, step=30, digits=6, algo=hashlib.sha1):
    return hotp(key, int(t)//step, digits, algo)
key = b"12345678901234567890"          # the RFC test secret, not a real one
for t, want in [(59, "94287082"), (1111111109, "07081804"), (20000000000, "65353130")]:
    print(t, totp(key, t, digits=8), want)
print("hotp counter 0:", hotp(key, 0), "(RFC 4226 says 755224)")
# Output:
# 59 94287082 94287082
# 1111111109 07081804 07081804
# 20000000000 65353130 65353130
# hotp counter 0: 755224 (RFC 4226 says 755224)
```

TOTP is a real improvement over a password alone, but the code is just six digits that a victim can type into a fake page, and the attacker relays it within 30 seconds. The same applies to SMS codes (which also suffer from SIM swapping) and to "approve this sign-in" push prompts (which suffer from **MFA fatigue**: the attacker triggers prompt after prompt until the tired user taps Approve).

**Passkeys and WebAuthn.** **WebAuthn** is a W3C browser API, and with the FIDO Alliance's CTAP protocol it forms **FIDO2**. The user's device (a phone, laptop or hardware security key, called the **authenticator**) holds a private key per site. At registration the site stores the matching public key. At login:

1. The site sends a random **challenge**.
2. The browser tells the authenticator the site's **origin** (for example `https://bank.example`) and asks it to sign the challenge plus that origin, after the user unlocks it with a fingerprint, face or PIN.
3. The site verifies the signature with the stored public key.

The origin is written into the signed data by the *browser*, not by the page. A phishing site on another domain cannot get a valid signature for the real origin, and the private key never leaves the device. This toy uses `openssl` to show the effect (it is not the real WebAuthn message format; the real one signs authenticator data and a hash of `clientDataJSON`, which contains the challenge and the origin):

```bash
openssl ecparam -name prime256v1 -genkey -noout -out dev.pem
openssl ec -in dev.pem -pubout -out dev.pub
printf '{"challenge":"r4nd0m-ch4llenge","origin":"https://bank.example"}' > real.json
openssl dgst -sha256 -sign dev.pem -out real.sig real.json
openssl dgst -sha256 -verify dev.pub -signature real.sig real.json
printf '{"challenge":"r4nd0m-ch4llenge","origin":"https://bank-login.example"}' > phish.json
openssl dgst -sha256 -verify dev.pub -signature real.sig phish.json
# Output (the second command prints two extra error lines before the last one; trimmed here):
# Verified OK
# Verification failure
```

A **passkey** is a WebAuthn credential that can be *discoverable* (the device can offer it without you typing a username) and often **synced** between your devices through the platform account (for example iCloud Keychain, Google Password Manager or a password manager). Hardware security keys hold *device-bound* credentials that do not sync.

> **Pitfall:** "We have MFA" does not mean "we are phishing resistant". TOTP, SMS and push approvals can all be relayed by a fake login page in real time. Only origin-bound credentials (WebAuthn, passkeys, smart cards) defeat that.

> **Tip:** Rank factors for your admins and cloud consoles: passkey or hardware key first, TOTP as fallback, SMS only where nothing else exists, and no factor at all never.

**Recovery is part of the design.** Attackers rarely break the strong factor; they use the weakest path around it. Password reset emails, "lost my phone" flows and support-desk resets all bypass your careful login. Good practice: send a single-use, short-lived, random reset token (stored hashed, like a password); never reveal whether an email address exists; notify the user on every reset and factor change; require a strong factor or a waiting period before changing recovery options; give users backup codes and teach the help desk to verify identity by a defined procedure. Remember that for any account, the recovery channel (usually the mailbox) is effectively the top credential.

::: deeper
**Credential stuffing and rate limits.** Attackers replay username and password pairs leaked from other sites, relying on reuse. Defences: breached-password checks, per-account and per-IP throttling (with care, so that the attacker cannot lock out real users), bot detection, and above all MFA. Do not confuse this with brute force against one account; stuffing tries one likely password per account.

**Why hashing is not encryption.** You never need the password back, only to check a guess. A **pepper** (a secret key mixed in, kept outside the database, for example in a key management service) adds protection when only the database leaks. It does not replace salts or slow hashing.

**Timing-safe comparison.** Compare hashes with a constant-time function (`hmac.compare_digest` above), so the time taken does not reveal how many leading bytes matched.

**What WebAuthn stores.** The server keeps a credential id, a public key, and a signature counter. Because the private key is per site, a breach of the site's database leaks nothing usable elsewhere. *Attestation* (proof of what authenticator model was used) is optional and mostly used in enterprises. Check the current spec level at w3.org: Level 2 is a W3C Recommendation and work on Level 3 has been going on.

**Bootstrapping and account recovery for passkeys.** Synced passkeys are recoverable if the platform account is recoverable, which moves the trust to that account. Enterprises often keep two hardware keys per admin.

> **Interview:** "Why is a passkey more secure than a password plus TOTP?" A password and a TOTP code are both secrets the user can be tricked into typing into a fake site, and the attacker can replay them. A passkey is a private key that never leaves the authenticator, and the browser binds each signature to the real origin, so a look-alike domain gets nothing usable. There is also no shared secret on the server to steal: a database breach yields only public keys.

> **Interview:** "How would you store passwords?" A unique random salt per user and a slow, memory-hard algorithm: Argon2id where available, otherwise scrypt, bcrypt or PBKDF2 with current work factors from the OWASP cheat sheet. Tune the cost to around a hundred milliseconds or more on your hardware, compare in constant time, and support upgrading the hash on next login when parameters change.
:::

::: check
?? Why is a salt stored next to the hash not a problem?
A salt is not a secret. Its job is to make every stored hash unique, so an attacker cannot use one precomputed table for all users and must attack each hash separately. The slow hash, not the salt, is what makes each guess expensive.

?? Why can a fake website relay a TOTP code but not a WebAuthn signature?
A TOTP code is just digits the user types, so the fake site can forward it to the real site within the 30-second window. A WebAuthn signature covers the origin the browser reports, so a signature made for the fake origin fails verification at the real site.

?? Name two ways an attacker bypasses strong MFA without breaking it.
Attack the recovery path (password reset through a compromised mailbox, or a help-desk reset), or fatigue the user with push prompts until one is approved. Stealing a session cookie after login also skips the login entirely.
:::

::: resources
- Article: [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) · current algorithm choices and work factors
- Spec: [RFC 6238: TOTP](https://www.rfc-editor.org/rfc/rfc6238) · the time-based one-time password algorithm, with test vectors
- Docs: [NIST SP 800-63B: authentication and lifecycle management](https://pages.nist.gov/800-63-4/sp800-63b.html) · what the US guidelines say about passwords and authenticators
- Docs: [passkeys.dev](https://passkeys.dev/) · practical guide for developers on passkeys and WebAuthn
- Video: [How NOT to Store Passwords! (Computerphile)](https://www.youtube.com/watch?v=8ZtInClXe1Q) · hashing, salting and why plain storage fails
- Video: [PASSKEYS: what they are, why we want them and how to use them (John Savill)](https://www.youtube.com/watch?v=RWcXKQcwBRY) · a full walk through the passkey model
- Blog: [Have I Been Pwned: Pwned Passwords API](https://haveibeenpwned.com/API/v3#PwnedPasswords) · the k-anonymity breached password check
:::

### Sessions, cookies and token-based authentication

::: plain
HTTP has no memory: each request arrives as a stranger. A session is like a coat-check ticket. You prove who you are once at the desk, you get a numbered ticket, and from then on you just show the ticket. The ticket is worthless without the cloakroom's records (server-side sessions), or it is a sealed note that carries everything the staff need to read (a token). Either way, whoever holds the ticket is treated as you, so it must be hard to guess, hard to steal and easy to cancel.
:::

**Server-side sessions.** After a successful login the server creates a random **session id** (at least 128 bits from a cryptographically secure generator), stores `id -> {user, created, ...}` in memory, a cache such as Redis or a database, and sends the id to the browser in a `Set-Cookie` header. The browser returns it in a `Cookie` header on every request to that site. The id carries no meaning; the state lives on the server, so logging someone out or banning them is just deleting the row.

**Cookie attributes** decide who can read and send the cookie. They are defined by RFC 6265 (and refined in later drafts that browsers follow):

| Attribute | What it does | Use it for |
|---|---|---|
| `HttpOnly` | Hides the cookie from JavaScript (`document.cookie`) | Limits damage from cross-site scripting (XSS): script cannot read the id, although it can still make requests as the user |
| `Secure` | Sends the cookie only over HTTPS | Stops leaking it on plain HTTP |
| `SameSite=Lax` or `Strict` | Limits sending the cookie on cross-site requests | Main defence against cross-site request forgery (CSRF); browsers treat a missing attribute as `Lax` today |
| `Path`, `Domain` | Scope of URLs and hosts | Omit `Domain` so the cookie stays on the exact host |
| `Max-Age` / `Expires` | Lifetime | Short idle and absolute timeouts |
| `__Host-` name prefix | Forces `Secure`, `Path=/`, no `Domain` | Stops sibling subdomains overwriting the cookie |

Here is a toy server (Python standard library, bound to `127.0.0.1`) that logs a user in and sets a session cookie. The relevant handler:

```python
elif self.path == "/login":            # issue a fresh id at every login
    sid = secrets.token_urlsafe(16)
    SESSIONS[sid] = "alice"
    self.reply(200, "logged in\n", [("Set-Cookie",
        f"sid={sid}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600")])
```

```bash
curl -si http://127.0.0.1:18091/login | sed -n '1p;/Set-Cookie/p'
# Output (the id is random):
# HTTP/1.0 200 OK
# Set-Cookie: sid=Y6DbeRuDqjvTDv8X58UjWA; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600
```

(`curl` still sends it back over plain `http://` on loopback because it does not enforce `Secure` the way browsers do; real browsers treat `localhost` specially too.)

**Session fixation.** If the server keeps whatever session id the client arrives with, and merely marks it as logged in, an attacker who can plant a known id in the victim's browser (through a link, a sibling subdomain, or a cookie-setting flaw) waits for the victim to log in and then reuses that same id. The fix is to issue a **new id at login** (and at privilege changes), and invalidate the old one. The toy server has a deliberately flawed `/login-fixable` route to show it:

```bash
# flawed route: the attacker chose sid=known123 and the victim logs in with it
curl -s -b 'sid=known123' http://127.0.0.1:18091/login-fixable
curl -s -b 'sid=known123' http://127.0.0.1:18091/me
# Output:
# logged in, sid kept
# you are alice
```

```bash
# fixed route, on a fresh server: a new id is issued, the attacker's id is worthless
curl -si -b 'sid=known123' http://127.0.0.1:18091/login | sed -n '/Set-Cookie/p' | cut -c1-30
curl -s -b 'sid=known123' http://127.0.0.1:18091/me
# Output (id random):
# Set-Cookie: sid=yfCv9qehTBqY0e
# you are nobody
```

(In my first run the second check said `you are alice`, because the flawed route had already stored `known123` on the same server. That is exactly the lesson: the old id must be discarded, not only ignored.)

**Token-based authentication.** Instead of a lookup, the server can give the client a **self-contained token** signed by the server (the JWT in the next topic) and the client sends it in an `Authorization: Bearer ...` header. **Bearer** means whoever bears the token can use it. Tokens suit APIs called by mobile apps, other services and single-page apps, and avoid a shared session store across many servers.

| | Server-side session | Signed token (for example JWT) |
|---|---|---|
| State | On the server | In the token |
| Revocation | Delete the row | Hard: wait for expiry or keep a deny list |
| Scaling | Needs shared store | Any server with the key can verify |
| Size per request | Tiny id | Hundreds of bytes |
| Typical storage in a browser | `HttpOnly` cookie | Memory, or cookie (storing in `localStorage` exposes it to any script) |
| CSRF risk | Yes, if cookie-based | Only if sent automatically (a cookie) |

> **Pitfall:** "We use JWTs, so we are stateless and safe" is a common slogan and a common trap. The moment you need logout, account disablement or permission changes to take effect at once, you need server-side state again, and many teams rebuild sessions badly on top of tokens. For a browser-based website with one backend, a boring server-side session in an `HttpOnly`, `Secure`, `SameSite` cookie is usually the better default.

> **Tip:** Use your framework's session support rather than writing your own, set both an idle timeout and an absolute lifetime, rotate the id at login, and destroy it on logout on the server side (clearing the browser cookie alone is not logout).

**CSRF in one paragraph.** Because browsers attach cookies automatically, a malicious page can make the victim's browser send a request (a form post to `https://bank.example/transfer`) with the victim's cookie. `SameSite` cookies stop most of this; anti-CSRF tokens (a secret value in the form that the attacker cannot read) and checking `Origin` headers cover the rest. The web security section treats it fully.

::: deeper
**Where session ids get stolen.** XSS (mitigated, not solved, by `HttpOnly`), network sniffing on HTTP (`Secure` plus HSTS), logs and URLs (never put a session id in a URL), malware on the endpoint, and **session hijacking by stolen cookie from an infostealer**, which bypasses MFA because the login already happened. Defences: short lifetimes, re-authentication for sensitive actions, binding to device signals where feasible, and detecting use from two places at once. Newer browser work (Device Bound Session Credentials) aims to make stolen cookies less useful; check browser documentation for the current status.

**Sticky sessions vs shared store.** A load balancer can pin a user to one server that keeps sessions in memory, but a restart loses them and scaling is uneven. A shared store (Redis) or signed client-side session data avoids that. Signed and encrypted client-side sessions (as in some frameworks) are tokens again and inherit the revocation issue.

**Cookie quirks.** Cookies ignore ports and are shared by scheme-less sibling hosts unless you use `__Host-`. "Site" for `SameSite` means the registrable domain (for example `example.com`), so `a.example.com` and `b.example.com` are *same-site* but not *same-origin*.

> **Interview:** "What is session fixation and how do you prevent it?" The attacker gets the victim to use a session id the attacker already knows; if the server keeps that id through login, the attacker is logged in too. Prevent it by generating a new session id on login and on privilege change, invalidating the old one, and never accepting ids from URLs.

> **Interview:** "Cookies or tokens for a web app?" For a first-party browser app with a single backend: a server-side session in a `Secure`, `HttpOnly`, `SameSite` cookie, plus CSRF protection. Tokens in headers fit APIs used by mobile apps and other services; in a browser they must be kept out of `localStorage` if XSS is a concern, and you must plan for revocation and short lifetimes.
:::

::: check
?? What does `HttpOnly` protect against, and what does it not?
It stops JavaScript from reading the cookie, so an XSS bug cannot copy the session id out. It does not stop that script from sending requests as the logged-in user, and it does not stop CSRF.

?? Why must a session id be regenerated after login?
If an attacker planted a known id before login, keeping it lets the attacker share the authenticated session. A fresh id issued after authentication makes any previously known id worthless.

?? What is the main weakness of self-contained tokens compared with server-side sessions?
Revocation. The server does not look anything up, so it cannot cancel a token before it expires without adding state such as a deny list, which reintroduces the lookup.
:::

::: resources
- Docs: [MDN: Using HTTP cookies](https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies) · every cookie attribute with browser behaviour
- Article: [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) · id strength, lifecycle, fixation, timeouts
- Spec: [RFC 6265: HTTP State Management Mechanism](https://www.rfc-editor.org/rfc/rfc6265) · the cookie standard
- Article: [OWASP Cross-Site Request Forgery Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html) · SameSite, tokens and Origin checks
- Video: [Cookies vs Sessions vs JWT Authentication Explained](https://www.youtube.com/watch?v=z9-_YQWxwJ4) · the three models side by side
- Lab: [PortSwigger: Authentication vulnerabilities](https://portswigger.net/web-security/authentication) · free labs on login, session and reset flaws
- Blog: [Julia Evans: how cookies work (zines and posts)](https://jvns.ca/) · friendly explanations of browser and HTTP behaviour
:::

### JSON Web Tokens: structure, signing and the classic mistakes

::: plain
A JWT is a sealed letter with a wax stamp. Anyone can read the letter (it is only encoded, not secret), but the stamp proves the issuer wrote it and nobody changed a word since. The danger is not the letter; it is the person at the door who checks the stamp badly, or who accepts a letter that says "no stamp needed".
:::

**Structure.** A JSON Web Token (RFC 7519) is three Base64URL-encoded parts joined by dots: `header.payload.signature`. The **header** names the signing algorithm (`alg`) and usually the key (`kid`). The **payload** holds **claims**: statements such as `iss` (issuer), `sub` (subject, the user or service), `aud` (audience, who the token is for), `exp` (expiry time), `iat`, `nbf` and your own such as `role`. The **signature** covers the first two parts. The signed form is a JWS (RFC 7515); there is also an encrypted form (JWE), rarely used for access tokens. This script builds one with only the standard library and decodes it (secrets are throwaway):

```python
import base64, hashlib, hmac, json
def b64(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def unb64(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))
key = b"throwaway-demo-secret-32-bytes!!!!"
claims = {"iss": "https://auth.example", "sub": "user-42", "aud": "orders-api", "exp": 2000000000, "role": "viewer"}
h = b64(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
p = b64(json.dumps(claims, separators=(",", ":")).encode())
sig = hmac.new(key, f"{h}.{p}".encode(), hashlib.sha256).digest()
tok = f"{h}.{p}.{b64(sig)}"
print(tok)
print("header :", unb64(h).decode())
print("payload:", unb64(p).decode())
print("signature bytes:", len(unb64(tok.split('.')[2])))
# Output:
# eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJodHRwczovL2F1dGguZXhhbXBsZSIsInN1YiI6InVzZXItNDIiLCJhdWQiOiJvcmRlcnMtYXBpIiwiZXhwIjoyMDAwMDAwMDAwLCJyb2xlIjoidmlld2VyIn0.X3m7SZ7CI4-TSKBFuZvoAk6y78kkgaUqgVeo9Uj8yk4
# header : {"alg":"HS256","typ":"JWT"}
# payload: {"iss":"https://auth.example","sub":"user-42","aud":"orders-api","exp":2000000000,"role":"viewer"}
# signature bytes: 32
```

The payload is readable by anyone who holds the token: **never put secrets in it.**

**Algorithms.** `HS256` is a MAC with one shared secret: whoever can verify can also forge, so use it only inside one trust domain. `RS256` (RSA) and `ES256` (ECDSA) use a private key to sign and a public key to verify, so many services can verify without being able to mint tokens. Issuers publish public keys at a **JWKS** (JSON Web Key Set) URL, and the `kid` header selects the key, which allows key rotation.

**Verifying properly.** A verifier must do *all* of this, in code or in a well-maintained library configured correctly:

1. Decide the allowed algorithm(s) *from your configuration*, never from the token.
2. Verify the signature with the key you trust for that issuer.
3. Check `exp` (and `nbf`), allowing a small clock skew.
4. Check `iss` matches the expected issuer.
5. Check `aud` contains *your* service.
6. Only then trust the claims.

**The classic mistakes, demonstrated.** The next program contains a *naive* verifier that trusts the `alg` field, and a *careful* one. Everything runs locally against a toy.

```python
def naive_verify(token, key):
    h, p, s = token.split(".")
    alg = json.loads(unb64(h))["alg"]
    if alg == "none":  return json.loads(unb64(p))       # the classic bug
    if alg == "HS256":
        if hmac.compare_digest(sign_hs256(f"{h}.{p}".encode(), key), unb64(s)):
            return json.loads(unb64(p))
    raise ValueError("bad signature")

def careful_verify(token, key, aud, iss):
    h, p, s = token.split(".")
    if json.loads(unb64(h)).get("alg") != "HS256": raise ValueError("alg not allowed")
    if not hmac.compare_digest(sign_hs256(f"{h}.{p}".encode(), key), unb64(s)): raise ValueError("bad signature")
    c = json.loads(unb64(p))
    if c["exp"] < time.time(): raise ValueError("expired")
    if c["aud"] != aud: raise ValueError("wrong audience")
    if c["iss"] != iss: raise ValueError("wrong issuer")
    return c
# Output when the attacker edits the role to admin and sets alg to none, and then other mistakes:
# naive verifier accepts it: admin
# careful verifier rejects it: alg not allowed
# tampered payload: bad signature
# token for another API: wrong audience
# old token: expired
# good token: user-42
```

1. **`alg: none`.** The JWS spec defines an unsigned variant. A verifier that lets the token choose the algorithm accepts a forged token with an empty signature. Modern libraries reject it by default; the fix in your own code is to pin the allowed algorithms.
2. **Algorithm (key) confusion.** A service expects `RS256` but its library, given a key, also accepts `HS256`. The attacker signs a token with HMAC using the service's *public* key (which is public) as the HMAC secret. The toy below shows it with a real RSA key pair generated by `openssl` (throwaway):

```python
def confused_verify(token, pubpem):
    h, p, s = token.split("."); alg = json.loads(unb64(h))["alg"]; data = f"{h}.{p}".encode()
    if alg == "RS256": ok = rs_verify(data, unb64(s), pubpem)
    elif alg == "HS256": ok = hmac.compare_digest(sign_hs256(data, open(pubpem,"rb").read()), unb64(s))  # BUG
    else: ok = False
    if not ok: raise ValueError("bad signature")
    return json.loads(unb64(p))
# Output:
# real RS256 token accepted: viewer
# attacker HS256 token signed with the public key accepted: admin
```

   The bug is one line: the key for `RS256` was reused as an HMAC key for `HS256`. Defence: pin the algorithm per key, and use libraries that type keys by algorithm.
3. **Weak HMAC secrets.** A short or guessable `HS256` secret can be cracked offline from one token. Use at least 256 random bits.
4. **Unchecked `aud` and `iss`.** A token issued for the billing API is accepted by the orders API, because both trust the same issuer. Always check the audience.
5. **`kid` and `jku` or `jwk` headers trusted blindly.** If the verifier fetches keys from a URL named in the token, or uses a key embedded in it, the attacker supplies their own. Only fetch keys from a fixed, configured JWKS URL.
6. **No revocation plan.** A stolen access token works until `exp`. Keep lifetimes short (minutes), use refresh tokens that the server *can* revoke, and for urgent cases keep a small deny list of `jti` values or session ids.
7. **Sensitive data in the payload, or tokens in URLs and logs.**

> **Pitfall:** Decoding a JWT is not verifying it. Tools like `jwt.io` show the payload of any token, valid or forged. Code that does `json.loads(base64decode(payload))` and acts on the result has no authentication at all.

> **Tip:** Follow the JWT best current practice, RFC 8725, and use the explicit "required claims" and "allowed algorithms" options of a maintained library. For access tokens, RFC 9068 defines a profile (`typ: at+jwt`) that helps stop an ID token being accepted as an access token.

::: deeper
**Short-lived access, revocable refresh.** A common design: an access token valid for 5 to 15 minutes, and a refresh token stored server-side (or as an opaque random string) that can be rotated and revoked. Each refresh issues a new pair; reuse of an old refresh token signals theft and revokes the whole family.

**Opaque tokens and introspection.** Instead of a JWT the server can hand out a random string and look it up (RFC 7662 token introspection). That gives instant revocation at the cost of a lookup. Large platforms mix both: JWTs at the edge, opaque tokens inside.

**Asymmetric costs.** ES256 signatures are small and fast; RSA verification is quick but signing costs more and tokens are bigger. `EdDSA` (Ed25519) is supported in newer libraries. JWT sizes matter because they ride on every request and can push headers past server limits.

**JWT vs PASETO and others.** Some designs avoid algorithm negotiation entirely (PASETO, Fernet). The lesson is the same: do not let the attacker choose the cryptography.

> **Interview:** "A service accepts JWTs signed with RS256. What can go wrong?" The token header could select another algorithm (`none` or `HS256` with the public key as secret) if the verifier trusts it, so pin the algorithm. Also check `exp`, `iss` and `aud`, fetch keys only from a configured JWKS, handle key rotation through `kid`, and plan revocation because the token is valid until it expires.

> **Interview:** "JWT or session cookie?" A JWT is good for carrying verified claims between services and for short-lived access tokens; its weakness is revocation. A server-side session is simpler and revocable for a browser app. It is not an either-or: many systems use a cookie session for the browser and JWTs service to service.
:::

::: check
?? Is the payload of a signed JWT confidential?
No. It is only Base64URL-encoded, so anyone holding the token can read it. The signature gives integrity and authenticity, not secrecy.

?? How does the `alg: none` attack work and what stops it?
The attacker changes the header to `none` and drops the signature; a verifier that believes the header accepts the token unsigned. Stop it by fixing the allowed algorithms in server-side configuration and rejecting anything else.

?? Why check the `aud` claim?
So that a token legitimately issued for one service cannot be replayed against another service that trusts the same issuer.
:::

::: resources
- Spec: [RFC 7519: JSON Web Token](https://www.rfc-editor.org/rfc/rfc7519) · claims and the token format
- Spec: [RFC 8725: JWT Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725) · the list of mistakes and what to do
- Lab: [PortSwigger Web Security Academy: JWT attacks](https://portswigger.net/web-security/jwt) · explanation and free labs for each attack
- Article: [jwt.io: Introduction](https://jwt.io/introduction) · structure and use cases, with a decoder
- Video: [JWT authentication bypass via algorithm confusion (PortSwigger Academy tutorial)](https://www.youtube.com/watch?v=-moVeEmhMhw) · worked lab solution, for a lab you run yourself
- Article: [OWASP JSON Web Token Cheat Sheet (Java)](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html) · secure handling, revocation and token sidejacking
- Spec: [RFC 9068: JWT profile for OAuth 2.0 access tokens](https://www.rfc-editor.org/rfc/rfc9068) · what an access-token JWT should contain
:::

### OAuth 2.0 and OpenID Connect: flows, scopes and tokens

::: plain
Imagine a hotel key card. You do not give the cleaner your house key (your password). The front desk issues a card that opens only one room, for one day, and can be cancelled. OAuth 2.0 is that front desk: it lets one application act on your behalf in another without ever seeing your password. OpenID Connect (OIDC) adds a second card that says *who you are*, so "Sign in with Google" can work.
:::

**Two jobs, often confused.** **OAuth 2.0** (RFC 6749) is about **delegated authorisation**: an app gets an **access token** with limited rights. It is *not* a login protocol by itself. **OpenID Connect** is a thin identity layer on top of OAuth 2.0 that adds an **ID token** (a JWT that says who logged in, how and when) and a standard `userinfo` endpoint. Use OIDC when the question is "who is this user?", and OAuth access tokens when the question is "may this app call that API for this user?".

**The four roles.**

| Role | Meaning | Example |
|---|---|---|
| Resource owner | The user who owns the data | You |
| Client | The app that wants access | A dashboard app |
| Authorisation server (AS) | Authenticates the user, issues tokens | Google, Okta, Keycloak |
| Resource server (RS) | The API that accepts access tokens | Google Drive API |

**Scopes** name the permission being asked for (`orders.read`, `openid`, `email`). The user (or an administrator) consents to them and the token carries only those.

[[fig:iam_oauth]]

**The authorisation code flow with PKCE.** This is the flow to use for web apps, single-page apps and mobile apps.

1. The client creates a random **code verifier**, and sends its hash, the **code challenge**, in the authorisation request along with `client_id`, `redirect_uri`, `scope` and a random `state`.
2. The browser goes to the AS, where the user logs in and approves.
3. The AS redirects back to the registered `redirect_uri` with a short-lived, single-use **authorisation code** and the same `state`.
4. The client calls the AS **token endpoint** directly (back channel), sending the code and the original **verifier**. The AS hashes it, compares with the stored challenge, and returns the access token (and, with OIDC, the ID token; often also a refresh token).

**PKCE** (Proof Key for Code Exchange, RFC 7636, pronounced "pixy") exists because the code travels through the browser, where another app or a log could capture it. Without the verifier, a stolen code is useless. PKCE was designed for mobile apps and is now recommended for *all* clients, including those with a secret. The S256 method is `BASE64URL(SHA256(verifier))`. Check against the RFC's own example:

```python
import hashlib, base64, secrets
def s256(v): return base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).rstrip(b"=").decode()
print(s256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "(RFC 7636 says E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM)")
v = secrets.token_urlsafe(32); print(len(v), "chars verifier,", len(s256(v)), "chars challenge")
# Output:
# E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM (RFC 7636 says E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM)
# 43 chars verifier, 43 chars challenge
```

To see the whole exchange I wrote a **toy authorisation server** (about 50 lines of Python, `127.0.0.1` only; it skips the login page and pretends the user `alice` already approved). These are its real responses:

```bash
# step 1: authorisation request (challenge = S256 of a fresh random verifier)
curl -si "http://127.0.0.1:18093/authorize?response_type=code&client_id=webapp&redirect_uri=http://127.0.0.1:18092/cb&state=xyz&code_challenge=$CH&code_challenge_method=S256"
# Location header (code shortened by me):  http://127.0.0.1:18092/cb?code=<one-time code>&state=xyz

# step 2a: a thief who stole the code but not the verifier
curl -s -d grant_type=authorization_code -d code=$CODE -d client_id=webapp \
     -d redirect_uri=http://127.0.0.1:18092/cb -d code_verifier=guessedguessedguessedguessedguessedguess http://127.0.0.1:18093/token
# {"error": "invalid_grant", "hint": "PKCE check failed"}

# step 2b: the real client, with the real verifier (new code; the first was burnt by the failed try)
# {"access_token": "at_<random>", "token_type": "Bearer", "expires_in": 300, "scope": "orders.read", "sub": "alice"}

# reusing that code a second time
# {"error": "invalid_grant"}
```

The `hint` field is a toy addition; real servers return only `invalid_grant` so they do not help attackers.

**Client credentials flow.** For machine to machine calls with no user (an Airflow job calling an API), the client authenticates itself to the token endpoint with its own credentials and gets an access token for itself:

```bash
curl -s -d grant_type=client_credentials -d client_id=batch-job -d client_secret=throwaway-client-secret -d scope=orders.write http://127.0.0.1:18093/token
# {"access_token": "at_<random>", "token_type": "Bearer", "expires_in": 300, "scope": "orders.write"}
curl -s -d grant_type=client_credentials -d client_id=batch-job -d client_secret=wrong http://127.0.0.1:18093/token
# {"error": "invalid_client"}
```

**Other flows and what to avoid.**

| Flow | Use | Note |
|---|---|---|
| Authorisation code + PKCE | Users signing in, any app type | The default |
| Client credentials | Service to service | Protect the secret; prefer workload identity (later topics) |
| Device authorisation (RFC 8628) | TVs, CLIs without a browser | Shows a code to enter on another device |
| Refresh token | Renewing access | Rotate; store securely |
| Implicit | Old single-page apps | Deprecated: tokens in the URL fragment |
| Resource owner password | Apps collecting the password | Deprecated: defeats the point of OAuth |

The current security guidance is RFC 9700, "Best Current Practice for OAuth 2.0 Security" (2025). It requires exact `redirect_uri` matching, PKCE, and discourages the implicit and password flows. "OAuth 2.1" consolidates these choices but was still an Internet-Draft when I last checked, so cite RFC 9700 and RFC 6749 in interviews.

**Tokens and OIDC specifics.** The ID token is for the *client* (check `iss`, `aud` equals your client id, `exp`, `nonce`); never send it to an API as a credential. The access token is for the *resource server*; the client should treat it as opaque. OIDC scopes: `openid` (required), `profile`, `email`. The discovery document at `/.well-known/openid-configuration` tells a client the endpoints and the JWKS URL.

> **Pitfall:** Using OAuth alone for login ("the app got an access token, so the user is logged in") causes the *confused deputy* and token substitution bugs. Use OIDC and validate the ID token and `nonce`.

> **Tip:** The `state` parameter ties the response to the browser session that started the flow; a client that ignores it is open to login CSRF. Generate it randomly and compare it on return.

::: deeper
**Redirect URI attacks.** If the AS accepts loose patterns, an attacker registers or finds a redirect that leaks the code (open redirectors, wildcard matching). The fix is exact string matching of registered URIs.

**Consent phishing.** A malicious app asks for broad scopes through a genuine consent page and gets a legitimate token; no password is stolen. Enterprises restrict who may consent and review third-party apps.

**Token binding and sender-constraining.** A bearer token works for anyone who holds it. DPoP (RFC 9449) and mutual TLS (RFC 8705) bind a token to a key held by the client so a stolen token fails.

**Token exchange (RFC 8693).** A service swaps an incoming token for one with a narrower audience to call the next service, which keeps "on behalf of" chains under control.

**Refresh token rotation.** Each use returns a new refresh token and invalidates the old; reuse of an old one signals theft.

> **Interview:** "Explain the authorisation code flow with PKCE." The client sends the user to the authorisation server with a hashed secret (the code challenge). After login the server sends back a one-time code via the browser. The client exchanges the code at the token endpoint and proves it started the flow by sending the original secret (the verifier). A thief who intercepts the code cannot use it. The result is an access token for the API, plus an ID token if OpenID Connect was requested.

> **Interview:** "OAuth vs OpenID Connect?" OAuth 2.0 authorises an app to access resources; it says nothing standard about who the user is. OpenID Connect adds an ID token and a standard userinfo endpoint so the app learns the user's identity in a verifiable way.
:::

::: check
?? What problem does PKCE solve?
The authorisation code passes through the browser or the device, where it can be intercepted. PKCE binds the code to a secret only the starting client knows, so an intercepted code cannot be exchanged.

?? Which flow should a nightly batch job with no user use, and what is its main risk?
Client credentials. The client secret is a long-lived password for the job, so it must be stored and rotated carefully, or replaced by platform workload identity.

?? What is the difference between an ID token and an access token?
The ID token is a JWT for the client that describes the authenticated user. The access token is for the resource server and describes what the client may do; the client should not depend on its contents.
:::

::: resources
- Spec: [RFC 6749: The OAuth 2.0 Authorization Framework](https://www.rfc-editor.org/rfc/rfc6749) · the core protocol
- Spec: [RFC 7636: PKCE](https://www.rfc-editor.org/rfc/rfc7636) · includes the test vector used above
- Spec: [RFC 9700: OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700) · the current security requirements
- Docs: [OpenID Connect Core 1.0](https://openid.net/specs/openid-connect-core-1_0.html) · ID token rules and the flows
- Docs: [oauth.net/2](https://oauth.net/2/) · index of the OAuth specifications and extensions
- Video: [OAuth and OpenID Connect in Plain English (Nate Barbettini, GOTO 2020)](https://www.youtube.com/watch?v=sSy5-3IkXHE) · clear 50-minute walk through flows and tokens
- Lab: [PortSwigger Web Security Academy: OAuth authentication](https://portswigger.net/web-security/oauth) · how OAuth implementations get attacked, with labs
:::

### SAML, SSO and federation

::: plain
Think of a passport. Your home country (the identity provider) checks who you are once and issues a passport; each foreign border (an application) trusts the passport because it trusts the issuing country, and never needs to see your birth certificate. **Single sign-on** means you log in once at the home authority and every app you visit accepts that proof. **Federation** is the trust agreement between the home authority and the apps, possibly in different organisations.
:::

**Vocabulary.** The **identity provider (IdP)** authenticates users and issues signed statements (Okta, Microsoft Entra ID, Google Workspace, ADFS, Keycloak). The **service provider (SP)** is the application that accepts them (Salesforce, Workday, an internal tool). **SAML 2.0** (Security Assertion Markup Language, OASIS, 2005) is the XML-based standard. The signed statement is an **assertion**, carried in a **SAML response**. **Metadata** XML files exchanged once contain each side's entity id, endpoints and signing certificate; that exchange is the trust setup.

**SP-initiated web SSO**, the common flow:

1. You open the app (the SP). It has no session for you.
2. The SP redirects your browser to the IdP with an `AuthnRequest` (in the URL, deflated and Base64 encoded: the **HTTP-Redirect binding**).
3. The IdP logs you in (or sees your existing IdP session, which is what makes it *single* sign-on).
4. The IdP returns a self-submitting HTML form that POSTs a signed `SAMLResponse` to the SP's **Assertion Consumer Service (ACS)** URL (the **HTTP-POST binding**).
5. The SP validates the signature, conditions and audience, and creates its own normal session.

The next script builds an `AuthnRequest` the way the redirect binding does and decodes it back, so you can see it is just compressed XML (the XML is one I wrote; it is not from a real IdP):

```python
import zlib, base64, urllib.parse
req = ('<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" '
       'xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_a1b2c3" Version="2.0" '
       'IssueInstant="2026-01-01T09:00:00Z" AssertionConsumerServiceURL="https://app.example/saml/acs">'
       '<saml:Issuer>https://app.example/saml/metadata</saml:Issuer></samlp:AuthnRequest>')
raw = zlib.compress(req.encode())[2:-4]          # raw DEFLATE, as the redirect binding requires
q = urllib.parse.quote(base64.b64encode(raw).decode())
print("SAMLRequest=" + q[:60] + "...", f"({len(q)} chars)")
back = zlib.decompress(base64.b64decode(urllib.parse.unquote(q)), -15).decode()
print(back == req)
# Output:
# SAMLRequest=fVBLSwNBDP4rS%2B52pisUDLsLi14K9dKqBy8Sx0AXdh5OMqU/32lLoR4Uvk... (280 chars)
# True
```

**What an assertion looks like.** The following is an abbreviated, hand-written example of the *shape* (I did not capture it from a real system, and it omits the signature block and namespaces for readability):

```text
<Response Destination="https://app.example/saml/acs" InResponseTo="_a1b2c3">
  <Issuer>https://idp.example/metadata</Issuer>
  <Assertion ID="_z9y8">
    <Issuer>https://idp.example/metadata</Issuer>
    <Signature>...</Signature>
    <Subject><NameID>asha@corp.example</NameID>
      <SubjectConfirmationData NotOnOrAfter="2026-01-01T09:05:00Z" Recipient="https://app.example/saml/acs"/></Subject>
    <Conditions NotBefore="..." NotOnOrAfter="...">
      <AudienceRestriction><Audience>https://app.example/saml/metadata</Audience></AudienceRestriction></Conditions>
    <AttributeStatement><Attribute Name="groups"><AttributeValue>finance</AttributeValue></Attribute></AttributeStatement>
  </Assertion>
</Response>
```

An SP must verify the XML signature against the IdP's certificate from metadata, then check `Destination`/`Recipient` (is it for me?), `Audience`, the validity window (`NotBefore`, `NotOnOrAfter`), that `InResponseTo` matches a request it sent, and that the assertion id has not been seen before (replay).

**SAML vs OIDC.**

| | SAML 2.0 | OpenID Connect |
|---|---|---|
| Format | XML, XML Digital Signature | JSON, JWT |
| Typical users | Enterprise SaaS, older internal apps, government and education | Modern web, mobile, APIs, consumer login |
| Mobile and single-page apps | Awkward | Designed for them |
| Setup | Metadata exchange, certificate rotation | Discovery document and JWKS |
| Still met because | Many vendors support it and enterprises already run it | It is the default for new work |

You will still meet SAML when a company connects a SaaS product to its corporate IdP, in older Hadoop and BI tools, and in university or government federations. For new systems choose OIDC unless a customer requires SAML.

**Provisioning and logout.** SSO proves identity at the moment of login; it does not create or remove accounts. **SCIM** (RFC 7644) automates provisioning, so removing a leaver at the IdP also removes their account in every app. Without it, the user's app account survives after they leave. Single logout exists in SAML but is unreliable in practice; design for short sessions.

> **Pitfall:** Not validating the XML signature against the *right element* is the classic SAML bug. **XML signature wrapping** attacks move the signed assertion to a harmless spot and add an unsigned forged one that a sloppy parser reads. Use a maintained SAML library, never hand-rolled XML parsing, and keep it updated, because several serious authentication bypass bugs have been found in SAML libraries over the years.

> **Tip:** When SAML login fails, decode the `SAMLResponse` (it is Base64 XML in a POST field; browser developer tools or a SAML tracer extension show it) and compare `Audience`, `Destination` and the clock with the SP's configuration. Clock skew and a wrong entity id cause most failures.

::: deeper
**IdP-initiated SSO** starts at the IdP portal with an unsolicited response. It has no `InResponseTo` to match, so it is more exposed to replay and login CSRF; many security teams disable it.

**Encrypted assertions and signing choices.** Responses may be signed, assertions may be signed, and assertions may be encrypted for the SP. Accepting an unsigned assertion, or one signed by any key in the document, is a vulnerability. Rotate IdP signing certificates with an overlap period, because SPs cache metadata.

**Federation beyond one company.** Trust can be bilateral (metadata swaps) or run through a federation hub (eduGAIN for research and education). Attribute release controls which user attributes cross the boundary, which matters for privacy law.

**Workforce vs customer identity.** Companies use SAML or OIDC for workforce SSO, and OIDC with social and passkey login for customers (CIAM). Cloud platforms such as Google Cloud allow external IdPs through workforce identity federation so staff use their corporate login for the cloud console.

> **Interview:** "Walk me through SAML SSO." The user visits the SP, which redirects them to the IdP with an authentication request. The IdP authenticates them and returns a signed assertion through the browser to the SP's ACS URL. The SP validates the signature, audience, destination and time window, then starts a local session. The trust was set up earlier by exchanging metadata with signing certificates.

> **Interview:** "Why would you still use SAML?" Because a customer or vendor only supports it, or because it is already deployed for enterprise SaaS. For new applications OIDC is simpler, JSON-based, and works for mobile and single-page apps.
:::

::: check
?? Who is the IdP and who is the SP in "log into Salesforce with the company login"?
The company's identity system (for example Entra ID or Okta) is the IdP. Salesforce is the SP, the application that relies on the IdP's assertion.

?? Name three things an SP must check in a SAML response besides "it looks right".
The signature against the IdP's certificate, that the audience and destination are itself, and that the time window is valid. Also that `InResponseTo` matches a request it made and that the assertion was not replayed.

?? Why is SCIM needed when you already have SSO?
SSO handles login, not the account lifecycle. SCIM creates, updates and deactivates users in each app, so a leaver's access disappears everywhere when the IdP record is removed.
:::

::: resources
- Docs: [SAML 2.0 Technical Overview (OASIS)](https://docs.oasis-open.org/security/saml/Post2.0/sstc-saml-tech-overview-2.0.html) · the official walk through of profiles and bindings
- Article: [OWASP SAML Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/SAML_Security_Cheat_Sheet.html) · validation checklist and known attacks
- Article: [Cloudflare Learning Center: What is SAML?](https://www.cloudflare.com/learning/access-management/what-is-saml/) · short introduction for newcomers
- Video: [What is SAML? A Comprehensive Guide with Examples](https://www.youtube.com/watch?v=4ULlJEupV-I) · the flow with worked examples
- Spec: [RFC 7644: SCIM protocol](https://www.rfc-editor.org/rfc/rfc7644) · automatic provisioning
- Blog: [Okta developer blog](https://developer.okta.com/blog/) · articles on OIDC, SAML and SSO patterns from an IdP vendor
:::

## Authorisation and enterprise identity

Once the system knows who you are, it must decide what you may do. This group starts with the models for expressing permissions (lists, roles, attributes, relationships), then turns to how companies run identity at scale: directories and Kerberos for the office network, zero trust for a world without a trusted network, cloud IAM for the platform you use every day, and finally how services themselves hold credentials without leaving long-lived passwords lying around.

The recurring theme is **least privilege**: give each principal only the access it needs, for only as long as it needs it. Every topic in this group is a way of making that practical rather than a slogan.

### Authorisation models: ACL, RBAC, ABAC and policy engines

::: plain
Think of an office building. An **access control list** is a guest list at each door: "Asha, Ben, Chen may enter". **Roles** are badge colours: everyone with a "finance" badge may enter the finance floor, and you change a person's access by changing their badge. **Attributes** are rules read off the situation: "you may enter if you work in finance, the document is not marked secret, and you are on the office network". A **policy engine** is the guard who reads those rules from a central rulebook instead of every door having its own opinions.
:::

**The four questions.** Any access decision is `allow(principal, action, resource, context)`. The models differ in how they express the rule.

| Model | Rule shape | Strength | Weakness |
|---|---|---|---|
| **ACL** (access control list) | Each resource lists who may do what | Simple, per-object | Hard to audit across thousands of objects |
| **RBAC** (role-based) | Users get roles; roles hold permissions | Easy to explain and review | Role explosion; cannot express "only your own records" |
| **ABAC** (attribute-based) | A rule over attributes of user, resource, action, context | Fine-grained and contextual | Rules get complex; harder to answer "who can access X?" |
| **ReBAC** (relationship-based) | Access follows relationships in a graph ("editor of the folder containing the doc") | Natural for sharing, as in Google Docs; modelled on Google's Zanzibar paper | Needs a graph store; different mental model |

**RBAC and ABAC, running.** The toy below implements both in a few lines and then shows the bug that matters most in practice. These are illustrations, not a production engine:

```python
ROLES = {"viewer": {"report:read"}, "editor": {"report:read", "report:write"},
         "admin": {"report:read", "report:write", "report:delete"}}
USER_ROLES = {"asha": {"editor"}, "ben": {"viewer"}}
def rbac(user, perm): return any(perm in ROLES[r] for r in USER_ROLES.get(user, ()))

def abac(user, action, res, ctx):
    if action == "read":  return user["dept"] == res["dept"] and res["classification"] != "secret"
    if action == "write": return user["id"] == res["owner"] and ctx["managed_device"]
    return False

DOCS = {1: {"owner": "asha", "text": "asha's payslip"}, 2: {"owner": "ben", "text": "ben's payslip"}}
def get_doc_broken(user, doc_id): return DOCS[doc_id]["text"]               # authenticated, never authorised
def get_doc_fixed(user, doc_id):
    d = DOCS[doc_id]
    if d["owner"] != user: raise PermissionError("403")
    return d["text"]
# Output:
# RBAC asha write : True
# RBAC ben write  : False
# RBAC ben delete : False
# ABAC read  own dept      : True
# ABAC write managed dev   : True
# ABAC write personal phone: False
# ABAC read secret         : False
# broken: ben asks for doc 1 -> asha's payslip
# fixed : ben asks for doc 1 -> 403
```

RBAC answers "can editors write reports?" but not "can Ben see *this* payslip?". That last question is **object-level authorisation**. Forgetting it is the top web API risk in the OWASP API Security Top 10 (2023 edition, "Broken Object Level Authorization", BOLA, also called IDOR). Authentication passed, the URL id was changed, and the server returned someone else's data. The cure is to check ownership or permission on every object access, on the server, by default.

**Policy as code.** Scattering `if user.role == "admin"` through services makes rules impossible to review. A **policy engine** separates the decision from the application: the app asks "may this principal do this?" and the engine answers from policies kept in version control. Two widely used ones (neither is installed on my machine, so the blocks below were **not run**; check the syntax against the current docs before using them):

```text
# Rego, for Open Policy Agent (OPA): NOT RUN here
package reports
import rego.v1
default allow := false
allow if {
    input.action == "read"
    input.user.dept == input.resource.dept
    input.resource.classification != "secret"
}
allow if {
    input.action == "write"
    input.user.id == input.resource.owner
    input.context.managed_device
}
```

```text
// Cedar (from AWS): NOT RUN here
permit (
  principal in Group::"finance",
  action == Action::"read",
  resource
) when { resource.dept == principal.dept && resource.classification != "secret" };

forbid (principal, action == Action::"write", resource)
unless { context.managed_device };
```

OPA is a general-purpose engine (CNCF project) used for Kubernetes admission, API gateways and Terraform checks. Cedar is a smaller language designed so policies can be analysed automatically; its `forbid` rules always win over `permit` rules, which makes "deny overrides" explicit.

**Designing permissions.**

1. Start from resources and actions, not from people. List what exists and what can be done to it.
2. Group actions into roles that match real jobs, and keep roles few. Use groups from the identity provider to assign them.
3. Add attributes or ownership checks only where roles are too coarse.
4. **Default deny.** No matching rule means no access.
5. Separate *who may grant* from *who may use*. Admin of a project should not automatically read its data.
6. Log every decision with principal, action, resource and outcome.
7. Review access regularly; remove roles that nobody uses.

> **Pitfall:** Checking permission only in the user interface (hiding the button) or only at the edge. An attacker calls the API directly. Enforce on the server that owns the data, and for every endpoint, including the ones that "no one links to".

> **Tip:** Write authorisation tests as a table: for each role and each endpoint, the expected status code. Add the "user A requests user B's object" case for every endpoint that takes an id.

::: deeper
**Where to enforce.** A **policy enforcement point** (PEP) sits in the request path (gateway, sidecar or library) and asks a **policy decision point** (PDP, such as OPA) which returns allow or deny, using data from a **policy information point** (roles, attributes). These names come from the XACML architecture and still appear in interviews.

**Coarse at the edge, fine in the service.** A gateway can check that a token has the scope `orders.read`. Only the orders service knows whether *this* order belongs to *this* customer. Use both.

**Data-layer enforcement.** Databases can enforce row-level rules: PostgreSQL row-level security, BigQuery row-level access policies and column-level policy tags. For a data engineer this is the layer where "analyst sees only their region" is best enforced, because it holds however the data is queried.

**Permissions explosion and checking.** ABAC rules can contradict each other. Cedar's design supports automated analysis of what a policy set allows; with OPA, write unit tests with `opa test`. Always test the *negative* cases.

**ReBAC at scale.** Google's Zanzibar paper describes a global system storing relationship tuples (`doc:1#editor@user:asha`) and answering check requests in milliseconds. Open-source systems in this style include SpiceDB and OpenFGA.

> **Interview:** "RBAC or ABAC?" RBAC is simple and auditable and fits coarse job functions, but it cannot express ownership or context and tends to role explosion. ABAC decides from attributes and handles ownership and context, at the price of complexity. In practice combine them: roles to get into a feature, attribute or ownership checks for the specific record.

> **Interview:** "What is IDOR or BOLA and how do you stop it?" The API takes an object id from the client and returns the object without checking that the caller may access it, so changing the id exposes others' data. Authorise every object access on the server using the authenticated identity, prefer indirect references or unguessable ids as a secondary measure, and add tests that request another user's object.
:::

::: check
?? Why does RBAC alone not prevent one customer reading another's invoice?
A role such as "customer" says what kind of user you are, not which records you own. The service must also check that the invoice belongs to the caller, an object-level or attribute check.

?? What does "default deny" mean in a policy system?
If no policy explicitly allows the request, it is refused. Missing rules fail closed rather than open.

?? What is the benefit of moving authorisation into a policy engine?
Decisions become consistent, reviewable and testable in one place, version-controlled like code, instead of being scattered as ad hoc conditions in each service.
:::

::: resources
- Article: [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) · least privilege, deny by default, enforce on every request
- Docs: [OWASP API Security Top 10 (2023): API1 Broken Object Level Authorization](https://owasp.org/API-Security/editions/2023/en/0xa1-broken-object-level-authorization/) · the most common API flaw
- Docs: [Open Policy Agent documentation](https://www.openpolicyagent.org/docs/latest/) · Rego language and deployment patterns
- Docs: [Cedar policy language](https://docs.cedarpolicy.com/) · syntax, semantics and examples
- Lab: [PortSwigger Web Security Academy: Access control](https://portswigger.net/web-security/access-control) · IDOR and privilege escalation labs
- Video: [Role-based access control (RBAC) vs. Attribute-based access control (ABAC)](https://www.youtube.com/watch?v=rvZ35YW4t5k) · short comparison
- Video: [Open Policy Agent (OPA) Tutorial for Beginners](https://www.youtube.com/watch?v=CdZ9v5T0GTE) · first Rego policy
:::

### Directory services: LDAP, Active Directory and Kerberos

::: plain
A company directory is the phone book and the ID office in one. It lists every person, computer and group, and it is the single place where passwords live. **LDAP** is the language for asking the phone book questions. **Active Directory** (AD) is Microsoft's directory, which bundles the phone book with a login service. **Kerberos** is that login service: like a theme-park wristband, you show your password once at the gate and afterwards tickets let you into each ride without showing it again.
:::

**LDAP.** The Lightweight Directory Access Protocol is a standard for reading and updating a hierarchical directory. Entries live in a tree and are named by a **distinguished name (DN)** such as `cn=Asha Rao,ou=Finance,dc=corp,dc=example`; an entry has attributes (`mail`, `memberOf`, `uid`). Applications use LDAP in two ways: to **look up** users and groups, and to **authenticate** with a *bind* (send a DN and password, and the server says yes or no). Plain LDAP listens on TCP 389 and can upgrade with StartTLS; LDAPS uses 636 with TLS from the start. Passwords in a simple bind travel in clear text unless the channel is encrypted, so always use TLS. A search looks like this (the command exists on macOS as `ldapsearch`, but I have no directory to query, so this was **not run**; the server, base DN and account are placeholders):

```bash
ldapsearch -H ldaps://ldap.corp.example -D "cn=svc-app,ou=Service,dc=corp,dc=example" -W \
  -b "ou=Finance,dc=corp,dc=example" "(&(objectClass=person)(mail=asha@*))" cn mail memberOf
```

The filter is a prefix-notation expression. If an application builds it by pasting user input, the user can inject filter syntax (**LDAP injection**): escape the special characters (`* ( ) \` and NUL) or use a library that does.

**Active Directory.** AD DS (Domain Services) runs on **domain controllers** (DCs). It combines an LDAP directory, a DNS zone, a Kerberos KDC, and **Group Policy** for pushing settings to machines. A **domain** is an administrative unit; domains form a **forest**. Windows machines *join* a domain and accept its logins. Linux servers can join too (via SSSD or Samba), and tools such as Hadoop, Kafka and Spark on-premise clusters often use AD for users and Kerberos for service authentication.

**Kerberos.** Kerberos (RFC 4120; MIT's Project Athena started it) authenticates over an untrusted network using **tickets** and shared secrets, never sending the password. The trusted third party is the **Key Distribution Center (KDC)**, which on AD runs on every DC (port 88).

[[fig:iam_kerberos]]

1. **AS exchange.** You log in. Your machine derives a key from your password and asks the KDC's Authentication Service for a **Ticket Granting Ticket (TGT)**. The KDC returns it sealed with the secret key of the special `krbtgt` account, so only the KDC can read it. It lasts hours.
2. **TGS exchange.** To use a service (a file share, a web app with SPN `http/reports.corp.example`), you present the TGT to the Ticket Granting Service, which returns a **service ticket** sealed with *that service's* key.
3. **AP exchange.** You give the service ticket to the service, which decrypts it with its own key and learns who you are. The service never talks to the KDC.

That last line explains the speed and the weakness. The toy below reproduces the *shape* (real Kerberos encrypts with AES and adds authenticators and timestamps; this uses HMAC-sealed tickets purely to illustrate who holds which key). It is my own simplified model, not the real protocol:

```python
def as_req(user):        # you log in once: the KDC hands back a TGT sealed with the krbtgt key
    return seal(KRBTGT, {"user": user, "exp": time.time()+36000})
def tgs_req(tgt, svc):   # you show the TGT and ask for a ticket for one service
    t = open_(KRBTGT, tgt)
    return seal(SERVICE, {"user": t["user"], "svc": svc, "exp": time.time()+600})
def service_accepts(ticket):   # the service checks with its own key, no call to the KDC
    return open_(SERVICE, ticket)
# Output:
# service sees: {'svc': 'http/reports.example.com', 'user': 'asha'}
```

**Typical attacks** (know the names and the defence; do not try them on systems you do not own and are not authorised to test):

| Attack | Idea | Defence |
|---|---|---|
| **Kerberoasting** | Any domain user can request a service ticket for an account with an SPN; the ticket is encrypted with a key derived from that account's password, so it can be guessed offline | Long random passwords (25+ characters) or group managed service accounts (gMSA), AES only, monitor unusual ticket requests |
| **AS-REP roasting** | Accounts without pre-authentication hand out material that can be cracked offline | Require pre-authentication |
| **Pass-the-ticket** | Steal a ticket from memory and reuse it | Protect endpoints, short lifetimes, credential guard |
| **Golden ticket** | With the `krbtgt` key an attacker forges any TGT | Protect DCs, reset `krbtgt` twice after a compromise |
| **Password spraying** | One common password against many accounts | MFA, lockout tuning, detection |
| **NTLM relay** | Relaying legacy NTLM authentications | Disable NTLM where possible, require SMB and LDAP signing |

The toy's offline-guessing part shows why Kerberoasting works. The "service password" is a weak, human-chosen one and the attacker holds only a ticket they legitimately requested:

```python
words = ["Password1", "Winter2023", "Summer2024", "Welcome1", "Letmein!"]
for w in words:
    try: open_(key_from_password(w), st); print("offline guess worked:", w); break
    except ValueError: pass
# Output:
# offline guess worked: Summer2024
```

No request goes to the KDC during the guessing, so lockout and alerting on failed logins never trigger. The defence is to make the password uncrackable, not to watch for failures.

> **Pitfall:** Running service accounts with human-style passwords that never change and privileges they do not need. A Kerberoasted, over-privileged service account is a common route from one workstation to domain admin.

> **Tip:** If you only remember one hardening list for AD: tiered administration (admins do not log into ordinary machines), long random service-account passwords or gMSA, SMB and LDAP signing, disabling legacy protocols, and auditing who can change Group Policy. These are the themes in Microsoft's and CISA's AD guidance.

::: deeper
**Clocks matter.** Kerberos tickets carry timestamps and servers reject a client whose clock differs by more than a few minutes (five by default on AD). Broken time sync is the top cause of "Kerberos does not work" tickets.

**Delegation.** A front-end service sometimes needs to act as the user towards a back end (say a web app querying a database). *Unconstrained delegation* stores the user's TGT on the server, so a compromise of that server yields user TGTs; constrained and resource-based delegation limit it. Interviewers for security roles ask about it.

**Encryption types.** RC4-based tickets are the easiest to crack; prefer AES. Microsoft has been tightening defaults, so check current documentation for your domain functional level.

**Trusts and the forest boundary.** Users in one domain can access another through trusts; a compromised child domain can often reach the forest root, which is why the forest, not the domain, is the security boundary.

**Where you meet it as a data engineer.** HDFS, Hive, Kafka (SASL/GSSAPI) and Spark clusters on Hadoop distributions use Kerberos. You obtain a ticket with `kinit`, list it with `klist`, and keytab files hold service keys for jobs. A keytab is equivalent to a password file, so protect it like one. (`kinit` and `klist` exist on macOS, but I have no realm to log in to, so I ran neither; their output would show my real principal.)

> **Interview:** "How does Kerberos work?" The client authenticates once to the KDC and receives a TGT. It uses the TGT to request service tickets, each encrypted with the target service's key. The service decrypts the ticket itself and trusts the identity inside; passwords are never sent and the service does not contact the KDC. Clock sync and correct SPNs are essential.

> **Interview:** "What is Kerberoasting and how do you defend?" An authenticated user requests a service ticket for an SPN account and cracks its password offline, since the ticket is encrypted with a key derived from that password. Defend with gMSA or long random passwords, AES-only encryption types, least privilege for service accounts, and monitoring for bursts of service-ticket requests.
:::

::: check
?? What is the difference between LDAP and Active Directory?
LDAP is a protocol for querying and updating a directory. Active Directory is a Microsoft product that includes an LDAP directory, Kerberos authentication, DNS integration and Group Policy.

?? Why does the service not need to contact the KDC when you present a ticket?
The ticket is sealed with the service's own secret key, shared only with the KDC. Being able to decrypt it proves the KDC issued it.

?? Why is Kerberoasting hard to detect by failed-login monitoring?
The guessing happens offline against a ticket the attacker obtained legitimately; no failed logins reach the domain.
:::

::: resources
- Spec: [RFC 4120: The Kerberos Network Authentication Service (V5)](https://www.rfc-editor.org/rfc/rfc4120) · the protocol definition
- Docs: [MIT Kerberos documentation](https://web.mit.edu/kerberos/krb5-latest/doc/) · admin and user guides, including `kinit` and keytabs
- Docs: [Microsoft: Kerberos authentication overview](https://learn.microsoft.com/en-us/windows-server/security/kerberos/kerberos-authentication-overview) · how Windows uses it
- Video: [Taming Kerberos (Computerphile)](https://www.youtube.com/watch?v=qW361k3-BtU) · Mike Pound explains tickets step by step
- Blog: [ADSecurity.org (Sean Metcalf)](https://adsecurity.org/) · Active Directory attack and defence write-ups
- Article: [OWASP LDAP Injection Prevention Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/LDAP_Injection_Prevention_Cheat_Sheet.html) · escaping and safe queries
- Lab: [TryHackMe: Kerberos and Active Directory rooms](https://tryhackme.com/) · hands-on in an intentionally vulnerable lab (needs a free account)
:::

### Zero trust: identity-aware access instead of the trusted network

::: plain
The old model was a castle with a moat: once you were inside the walls (on the office network or the VPN) you were trusted. Zero trust is a hotel with a key card on every door: being in the lobby gets you nothing, and each door asks who you are, whether your card is valid and whether it makes sense for you to be there now. "Never trust, always verify", and verify every time.
:::

**Why the perimeter failed.** Staff work from homes and cafés; applications run in clouds and SaaS; one stolen laptop or phished account on a flat internal network lets an attacker move sideways to everything. A VPN extends the trusted network to wherever the user is, and with it the risk.

**The idea.** **Zero trust** is a set of principles, not a product. NIST SP 800-207 defines the architecture: access to each resource is decided per request from identity, device state and context; the network location grants no trust; and all communication is secured. The pieces map onto a policy decision point and policy enforcement point (see the previous topic) sitting in front of every application.

**BeyondCorp.** Google described its own move in a 2014 paper, "BeyondCorp: A New Approach to Enterprise Security", and follow-up papers. Employees reach internal applications from any network through an **access proxy** that checks, for every request: the user (single sign-on, strong second factor), the **device** (is it a known, managed machine with a current OS and disk encryption?) and the **access policy** for that application. Google's commercial form includes **Identity-Aware Proxy (IAP)** for your own applications on Google Cloud.

**A toy identity-aware proxy.** The toy below is a local server that decides from a signed token *and* a device table. The policy is two lines: `/wiki` for anyone in `staff`, `/payroll` for `finance` on a device whose disk is encrypted and whose OS is patched. The tokens are throwaway HMAC tokens, standing in for an identity provider:

```bash
curl -s http://127.0.0.1:18094/wiki                                  # no token
# 401 no valid identity
curl -s -H "X-Token: $(tok asha staff laptop-17)" .../wiki           # staff, wiki
# 200 hello asha on /wiki
curl -s -H "X-Token: $(tok asha staff laptop-17)" .../payroll        # staff, payroll
# 403 group not allowed
curl -s -H "X-Token: $(tok ben finance laptop-17)" .../payroll       # finance, healthy laptop
# 200 hello ben on /payroll
curl -s -H "X-Token: $(tok ben finance laptop-99)" .../payroll       # finance, unencrypted laptop
# 403 device does not meet posture
```

(`tok` is a small shell function from my test script that mints the token; `...` stands for `http://127.0.0.1:18094`.) Same user, same network, different device state, different answer: that is the point.

**The building blocks.**

| Block | What it does | Example |
|---|---|---|
| Strong identity | SSO plus phishing-resistant MFA | OIDC with passkeys |
| Device posture | Is the device managed, encrypted, patched? | MDM, endpoint agent signals |
| Policy engine | Decides per request | Access proxy rules, OPA |
| Access proxy | Enforces in front of each app | IAP, Cloudflare Access, Tailscale |
| Micro-segmentation | Splits the network into small zones, each with its own rules | Kubernetes `NetworkPolicy`, cloud firewall tags, service mesh |
| Workload identity and mutual TLS | Services prove who they are to each other | SPIFFE IDs, mTLS in a mesh |
| Continuous evaluation | Re-check as risk changes | Revoke on a lost device |

**Micro-segmentation** answers "what if an attacker is already inside?". Instead of one flat network, every workload may talk only to the few others it needs. A compromised web server then cannot reach the database server that holds unrelated data. In Kubernetes this is `NetworkPolicy`; in the cloud it is firewall rules by service account or tag; in a mesh it is mutual TLS with per-service authorisation policies.

**Moving to zero trust** is gradual. Common order: get strong identity and MFA everywhere; inventory applications and devices; put the most sensitive apps behind an identity-aware proxy; segment networks; then retire the broad VPN. Measure by what attackers can reach from one compromised account.

> **Pitfall:** Buying "a zero trust product" and calling the job done. Without device inventory, good identity hygiene and least-privilege policies the proxy only moves the perimeter. Zero trust is also not "no network security": firewalls, segmentation and TLS remain.

> **Tip:** Try the simplest useful step first: put one internal web tool (a Grafana, an Airflow UI) behind an identity-aware proxy with SSO and group-based access, then remove it from the VPN-only list. That gives a real data point for the wider plan.

::: deeper
**What the proxy passes on.** An identity-aware proxy normally adds a signed header (on Google Cloud IAP, `x-goog-iap-jwt-assertion`) that the application must verify, and it must reject requests that bypass the proxy, otherwise an attacker who reaches the app directly skips every check. The JWT rules from earlier apply: pin the algorithm, check `aud`, `iss`, `exp`.

**Device trust is a signal, not proof.** A compromised but "healthy" device passes posture checks. Combine signals, keep credentials short-lived and bound to devices where possible.

**Trade-offs.** Per-request checks add latency and a new critical dependency (if the policy service is down, nobody works), so design it as highly available with cached decisions. Legacy protocols that do not speak HTTP (old databases, SMB) need tunnelling proxies.

**Relation to the CIA triad and to defence in depth.** Zero trust does not replace layered controls; it changes where trust decisions are made and removes "inside the network" as a reason to allow anything.

> **Interview:** "What is zero trust?" A model where no request is trusted because of where it comes from. Every access is authenticated, authorised against policy using user identity, device health and context, and encrypted, and access is the minimum needed. In practice: SSO with strong MFA, an identity-aware proxy in front of apps, device posture checks, micro-segmentation and short-lived credentials.

> **Interview:** "How is BeyondCorp different from a VPN?" A VPN puts you on the internal network and trusts you broadly once connected. BeyondCorp keeps all apps reachable from the internet behind an access proxy that checks user, device and policy for each request to each application, so there is no trusted network to move around in.
:::

::: check
?? Why is "inside the VPN" a weak basis for trust?
Any compromised account or device that connects receives the same broad network reach, so one phished user can move sideways to many systems.

?? Name two signals a zero trust access decision can use besides the username.
Device posture (managed, encrypted, patched), location or network risk, time, the sensitivity of the application, and recent anomalies.

?? What is micro-segmentation for?
To limit lateral movement: each workload can talk only to the few peers it needs, so a breach in one place does not expose the rest.
:::

::: resources
- Docs: [NIST SP 800-207: Zero Trust Architecture](https://csrc.nist.gov/pubs/sp/800/207/final) · the reference definition and deployment models
- Article: [BeyondCorp: A New Approach to Enterprise Security (Google Research)](https://research.google/pubs/beyondcorp-a-new-approach-to-enterprise-security/) · the 2014 paper
- Docs: [Google Cloud Identity-Aware Proxy overview](https://cloud.google.com/iap/docs/concepts-overview) · how IAP enforces access and what your app must verify
- Article: [Cloudflare Learning Center: What is Zero Trust?](https://www.cloudflare.com/learning/security/glossary/what-is-zero-trust/) · plain introduction
- Docs: [CISA Zero Trust Maturity Model](https://www.cisa.gov/zero-trust-maturity-model) · stages and pillars for planning
- Video: [Zero Trust Explained in 5 Minutes](https://www.youtube.com/watch?v=q2phcnesXvY) · quick overview
- Video: [Google on BeyondCorp: Empowering Employees with Security for the Cloud Era](https://www.youtube.com/watch?v=34VTSI_vgI0) · Google's own account of its rollout
:::

### Cloud IAM: roles, service accounts, least privilege and workload identity

::: plain
Cloud IAM is the building's master keyring and its logbook in one. Instead of handing people a key to the whole building, you write down "this person may open these doors". The twist is that most of the "people" are programs: your Spark job, your Airflow worker, your Cloud Run service. Each program gets its own named badge (a **service account**), and the safest badge is one that is handed to the program only while it runs and then expires by itself.
:::

**Google Cloud IAM in one sentence.** An **allow policy** attaches to a resource and is a list of **bindings**, each pairing a **role** (a bundle of permissions) with one or more **principals** (users, groups, service accounts). A request is allowed if some binding, on the resource or inherited from a parent, grants a role containing the needed permission. I could not run `gcloud` against a real account for this section, so **every `gcloud` command below was not run here**; they follow the documented syntax, with placeholder project and account names.

[[fig:iam_gcp]]

**The hierarchy.** Resources sit in a tree: organisation, folders, projects, then resources such as a BigQuery dataset or a bucket. Policies **inherit downward** and are **additive**: a role granted on a folder applies to every project under it, and a lower level cannot remove what a higher level grants (only **deny policies**, which override allow, can). Grant at the lowest level that works. Giving a role on the organisation because it is convenient gives it everywhere.

**Roles.**

| Kind | Example | Use |
|---|---|---|
| Basic (formerly "primitive") | `roles/owner`, `roles/editor`, `roles/viewer` | Avoid in production: thousands of permissions each |
| Predefined | `roles/bigquery.dataViewer`, `roles/storage.objectViewer`, `roles/bigquery.jobUser` | The normal choice; maintained by Google |
| Custom | `organizations/123/roles/etlRunner` | When no predefined role is narrow enough; you maintain it |

A permission is named `service.resource.verb` (for example `bigquery.tables.getData`). To let an analyst read one dataset and run queries, you combine a data role on the *dataset* with a job role on the *project*, rather than making them Editor:

```bash
# NOT RUN: shows the shape of the commands, with placeholder names
bq add-iam-policy-binding --member="group:analysts@corp.example" --role="roles/bigquery.dataViewer" my-project:sales
gcloud projects add-iam-policy-binding my-project \
  --member="group:analysts@corp.example" --role="roles/bigquery.jobUser"
```

**Grant to groups, not individuals**, so joiners and leavers are handled in the identity provider. **Conditions** add attributes to a binding, in the Common Expression Language, such as expiry (`request.time < timestamp("2027-03-01T00:00:00Z")`) or resource name prefixes.

**Service accounts.** A service account (SA) is an identity for a workload, with an email such as `etl-runner@my-project.iam.gserviceaccount.com`. It is both a principal (it can be granted roles) and a resource (others can be granted the right to use it). Rules of thumb from Google's best-practice pages:

1. **One service account per workload** (per pipeline, not one shared "data" account), named by purpose.
2. **Do not use the default service accounts** the platform creates (the Compute Engine default account used to receive the powerful Editor role automatically; check the current behaviour for your organisation and turn the automatic grants off).
3. **Grant only the roles the workload needs**, on the narrowest resource.
4. **Avoid downloadable keys.** A JSON key is a long-lived password file: it can be copied, committed to Git or sent in chat, and works from anywhere until someone deletes it. Google recommends alternatives, and the organisation policy constraint `iam.disableServiceAccountKeyCreation` blocks creating them.
5. **Separate who can *use* a service account from who can *administer* it.** `roles/iam.serviceAccountUser` lets a principal attach the SA to a resource (so the VM runs as it); `roles/iam.serviceAccountTokenCreator` lets a principal mint tokens as it (impersonation). Both are powerful: whoever holds them can act with every permission the SA has. That is **privilege escalation by chaining**, a classic cloud attack path.

**How a workload gets credentials without a key.**

- **Attached service account.** On Compute Engine, GKE nodes, Cloud Run, Cloud Functions and Dataproc you *attach* an SA to the resource. Code calls the client library, which asks the **metadata server** (`metadata.google.internal`, only reachable from inside that workload) for a short-lived access token. This is **Application Default Credentials** (ADC): the library looks for credentials in a standard order (environment variable, a local credential file, then the metadata server), so the same code runs on your laptop and in the cloud.
- **Impersonation.** A developer or CI job with permission to impersonate an SA gets short-lived tokens *as* it, with no key: `gcloud ... --impersonate-service-account=SA_EMAIL` (not run). It leaves an audit trail showing who impersonated whom.
- **Workload Identity Federation.** For code running *outside* Google Cloud, such as GitHub Actions, AWS or an on-premise scheduler, you create a workload identity pool that trusts the external identity provider. The job presents its own OIDC token (for GitHub Actions, a short-lived JWT naming the repository and branch); Google's Security Token Service exchanges it for a short-lived Google token. **No secret is stored anywhere.** Use an **attribute condition** to restrict which repository or branch may use the pool, otherwise any GitHub repository could.
- **Workload Identity Federation for GKE.** Kubernetes service accounts in a GKE cluster map to IAM principals directly, so a pod gets only the access you grant its Kubernetes service account, not the node's. (Older documents call this simply "Workload Identity"; the allow-policy member looks like `principal://iam.googleapis.com/projects/PROJECT_NUMBER/locations/global/workloadIdentityPools/PROJECT_ID.svc.id.goog/subject/ns/NAMESPACE/sa/KSA_NAME`. Not run; check the current page when you configure it.)

**Finding and shrinking excess access.** IAM Recommender suggests removing unused roles based on observed usage. Policy Troubleshooter explains why a given principal can or cannot do something. Cloud Audit Logs record admin activity by default and data access when enabled; you will use them in the incident response topics. Use **Policy Analyzer** for questions like "who can read this dataset?".

> **Pitfall:** The Editor or Owner role "just to get the pipeline working" and never reducing it. Basic roles also include the ability to change other things you do not intend, and they make every compromise of that account a compromise of the project.

> **Pitfall:** Committing a service account JSON key to a repository, even a private one. Assume the key is compromised from that moment; delete it, rotate, and audit its use. Bots scan public repositories within minutes.

> **Tip:** For a data pipeline: one SA per pipeline, `roles/bigquery.dataEditor` only on the target dataset, `roles/bigquery.jobUser` on the project, `roles/storage.objectViewer` on the source bucket, run as an attached SA on Cloud Run, Dataproc or Composer, and use Workload Identity Federation for CI. No JSON keys anywhere.

::: deeper
**Permission evaluation.** For each request Google evaluates deny policies first, then the union of allow bindings up the hierarchy, and (if the organisation uses them) Principal Access Boundary policies that limit which resources a principal may ever use. Organisation Policy (different from IAM) constrains *what configurations are allowed* (for example, no external IP addresses, restricted regions, no key creation) regardless of who asks.

**Token lifetimes.** Access tokens from the metadata server last about an hour; the library refreshes them transparently. Tokens minted by impersonation default to one hour and can be shortened. Short lifetimes shrink the window in which a stolen token is useful, though not to zero.

**VPC Service Controls** add a perimeter around Google APIs to limit data exfiltration even with valid credentials, a typical control for sensitive BigQuery data. It complements IAM: IAM says *who*, the perimeter says *from where*.

**Comparison with AWS.** The same ideas have other names: AWS uses IAM roles assumed through STS, instance profiles for attached identity, and OIDC federation for GitHub Actions. If you are asked to compare, say: roles you assume (AWS) versus service accounts you attach or impersonate (Google), with the same principle of short-lived credentials over static keys.

> **Interview:** "How do you give a CI pipeline access to Google Cloud without a service account key?" Use Workload Identity Federation: trust the CI system's OIDC provider in a workload identity pool, restrict it with an attribute condition to the exact repository and branch, and let the job exchange its short-lived OIDC token for a short-lived Google token (directly or by impersonating a service account). Nothing long-lived is stored.

> **Interview:** "What does least privilege mean on GCP, concretely?" A dedicated service account per workload, predefined or custom roles instead of basic roles, granted at the narrowest resource (dataset, bucket) rather than the project or folder, groups instead of individuals, conditions and expiry for temporary access, and regular cleanup guided by IAM Recommender and audit logs.

> **Interview:** "Why are `serviceAccountUser` and `serviceAccountTokenCreator` dangerous?" They let a principal act as a service account, so they are as powerful as every role that service account holds. A low-privileged user with that right on a highly privileged SA has escalated their access.
:::

::: check
?? Why are IAM policies in Google Cloud "additive" and what follows from that?
Access granted at a higher level (organisation, folder, project) is inherited and cannot be removed lower down by an allow policy. So grant roles at the lowest level that works, and use deny policies for hard exceptions.

?? Why is a service account key worse than an attached service account?
The key is a long-lived file that works from anywhere and can leak. An attached service account hands the workload short-lived tokens through the metadata server that only work from that workload.

?? What is the danger of an open-ended GitHub Actions workload identity pool?
If it does not restrict the repository or branch, any repository on GitHub could present a valid GitHub token and be treated as your deployment pipeline. An attribute condition limits it to your own repository.
:::

::: resources
- Docs: [Google Cloud IAM overview](https://cloud.google.com/iam/docs/overview) · principals, roles, policies and inheritance
- Docs: [Best practices for service accounts](https://docs.cloud.google.com/iam/docs/best-practices-service-accounts) · dedicated accounts, avoiding keys, disabling unused ones
- Docs: [Workload Identity Federation](https://cloud.google.com/iam/docs/workload-identity-federation) · replacing keys for workloads outside Google Cloud
- Docs: [Use IAM securely](https://cloud.google.com/iam/docs/using-iam-securely) · Google's least-privilege checklist
- Video: [Goodbye Service Account Keys, Hello Workload Identity Federation](https://www.youtube.com/watch?v=XcKT_0kFqBw) · walk through moving off keys
- Video: [Google Cloud IAM Explained: Roles and Permissions](https://www.youtube.com/watch?v=v7XxsM7oxJs) · the model with a console tour
- Article: [Application Default Credentials](https://cloud.google.com/docs/authentication/application-default-credentials) · how client libraries find credentials
:::

### Privileged access, secrets for services and just-in-time access

::: plain
A master key left under the doormat works for whoever finds it, for years. A safer building keeps its keys in a locked cabinet, lends a key only to someone who signs for it, and the key stops working at the end of the day. Privileged access management is that cabinet: powerful accounts and secrets are kept in a vault, handed out for a short time, and every loan is written in the log.
:::

**What is privileged.** A **privileged account** can change who has access or can reach everything: cloud organisation admins, database superusers, domain admins, the `root` user, CI systems that deploy to production, and service accounts with broad roles. Attackers aim at these first, because one of them turns a small foothold into a full breach. **Secrets** are the credentials software uses: database passwords, API keys, tokens, private keys and certificates.

**The four habits.**

1. **Do not store secrets in code, images or environment files in Git.** Secret scanners exist because this is the commonest leak.
2. **Keep secrets in a secrets manager** (Google Secret Manager, HashiCorp Vault, AWS Secrets Manager, Azure Key Vault) with access controlled by IAM and audit logs on every read.
3. **Prefer short-lived credentials**, issued on demand and expiring by themselves, over static ones that you must remember to rotate.
4. **Grant privilege just in time** and with approval, rather than standing permanently.

**Why "just an environment variable" is leakier than it looks.** Environment variables are convenient but show up in process listings, crash dumps, debug pages and container metadata. This demo creates (not starts) a throwaway container with a made-up password and reads it back from Docker's metadata, using the local `kindest/node` image. The container is named `iam-envdemo` and removed afterwards:

```bash
docker create --name iam-envdemo --pull=never -e DB_PASSWORD=throwaway-demo-pw \
  --entrypoint sh a1ed56cfb0e7 -c 'sleep 1'
docker inspect iam-envdemo --format '{{range .Config.Env}}{{println .}}{{end}}' | grep DB_
docker rm iam-envdemo
# Output:
# DB_PASSWORD=throwaway-demo-pw
```

Anyone who can run `docker inspect` (or read the Kubernetes pod spec, or the CI job log) sees the value in clear text. Files mounted from a secrets manager (for example Kubernetes secrets mounted as files, or the Secret Manager CSI driver) and credentials fetched at start-up are better, because they do not sit in the deployment description. (I tried a bind-mounted file as the alternative, but my Docker VM does not share that host folder, so I did not demonstrate it.)

**Short-lived credentials.** A credential that lives five minutes is worth little to a thief who reads your logs next week. This toy broker mints a signed token that expires after two seconds and checks it at once and after a pause (throwaway key, local only):

```python
t = mint("etl-job-7", "read:warehouse", ttl=2)
print("at once :", use(t))
time.sleep(3)
print("3 s later:", use(t))
# Output:
# at once : ok: etl-job-7 may read:warehouse
# 3 s later: rejected: expired
```

Real systems do this at scale. **HashiCorp Vault's dynamic secrets** create a database user on demand with a **lease**; when the lease ends, Vault deletes the user, and it can revoke all of a service's credentials at once. The commands look like this (documented syntax; **not run**, since Vault is not installed here):

```bash
vault read database/creds/readonly     # returns a fresh username, password and lease_id
vault lease revoke <lease_id>          # kills that credential immediately
```

Cloud platforms apply the same idea through the metadata server and federation (previous topic). **SPIFFE/SPIRE** gives each workload a short-lived identity document (an X.509 certificate or JWT with an ID like `spiffe://corp.example/ns/etl/sa/loader`) so services can authenticate each other with mutual TLS and no shared passwords.

**Finding leaked secrets.** Scanners (for example gitleaks, TruffleHog, GitHub secret scanning and push protection) look for known patterns and high-entropy strings in code and history. A minimal version of the idea, run on a made-up sample (the AWS key is the documented example key from AWS's own documentation, not a real one):

```python
import re
pats = {"AWS access key id": r"AKIA[0-9A-Z]{16}",
        "private key block": r"-----BEGIN (?:RSA |EC )?PRIVATE KEY-----",
        "generic secret assignment": r"(?i)(password|secret|token)\s*=\s*['\"][^'\"]{8,}['\"]"}
# sample text with a fake password, the AWS docs example key, and a PEM header line
# Output:
# AWS access key id            ['AKIAIOSFODNN7EXAMPLE']
# private key block            ['-----BEGIN RSA PRIVATE K']
# generic secret assignment    ['password = "hunter2hunte']
```

If a secret reaches Git, **rotating it** is the fix. Removing it from history does not help, because it may already be cloned or scraped.

**Privileged access management (PAM) and just-in-time (JIT) access.**

- **No standing admin.** Engineers work as ordinary users and **elevate** only for a task: a time-boxed role grant with a reason, an approval where the risk justifies it, automatic expiry, and a log entry. Google Cloud's Privileged Access Manager, AWS IAM Identity Center with temporary permission sets, Azure's Privileged Identity Management and tools such as Teleport or CyberArk implement this.
- **Separate admin identities.** Use a different account (with a hardware key) for privileged work, not your daily one with email and web browsing.
- **Break-glass accounts.** Two or three emergency accounts, very long random passwords stored offline, excluded from normal conditional access so they work when the IdP is down, and alarmed loudly whenever used.
- **Session recording and command auditing** for the most sensitive systems (bastion or proxy that records SSH and database sessions).
- **Rotation.** Where static secrets remain (third-party API keys), rotate on a schedule and immediately after any suspected exposure, and make rotation a tested, automated procedure: a rotation nobody has ever practised tends to break production the first time it is needed.

> **Pitfall:** Secrets in CI logs, in `docker history`, in shell history (`mysql -pSECRET`), in notebooks checked into Git, and in Terraform state files. The state file holds resource attributes in clear text, so it needs its own access control and encryption.

> **Tip:** Make "how do we rotate this?" a required answer for every secret in a design review. If the answer is "we cannot", the secret should not exist: find a way to use federation or a short-lived credential instead.

::: deeper
**Envelope encryption and KMS.** A key management service (Cloud KMS) keeps root keys in hardware-backed storage; applications ask it to encrypt or decrypt small data keys, so the key never leaves the service and every use is logged. Secret Manager and Vault build on the same idea.

**Vault seal and unseal.** Vault stores data encrypted under a master key that is itself protected (by Shamir key shares or auto-unseal through a cloud KMS). A restarted Vault is sealed until unsealed, a design trade-off that trades availability for protection of a stolen disk.

**Lease and revocation trade-offs.** Short leases mean applications must renew or re-fetch gracefully; many outages are caused by apps that cache a credential past its lease. Build renewal into the client and test with a short lease.

**Detecting misuse.** Alert on secret reads by unusual principals, on service-account key creation, on impersonation chains and on use of break-glass accounts. These events are rare and high-signal.

**Compliance framing.** Standards such as SOC 2 and ISO 27001 ask for evidence of least privilege, access reviews, and logging of privileged actions. JIT with logged approvals produces that evidence as a by-product.

> **Interview:** "How should an application get its database password?" Not from source code or a baked-in environment file. Store it in a secrets manager; the workload authenticates with its platform identity (attached service account or workload identity), fetches the secret or a short-lived credential at start-up, and renews it. Prefer dynamic, per-instance credentials with a lease, so each one can be revoked individually and leaks expire on their own.

> **Interview:** "What is just-in-time access and why use it?" Privileged roles are granted only when needed, for a limited time, after a request and sometimes an approval, and then removed automatically. It shrinks the window in which a stolen or misused admin account is dangerous and creates a clear audit record.

> **Interview:** "A secret was committed to a public repository. What do you do?" Treat it as compromised: revoke or rotate it at once, check audit logs for use since the commit, then clean the repository history and add scanning and push protection to prevent a repeat. Rotation comes first, because history rewriting does not recall copies.
:::

::: check
?? Why is rotating a leaked secret more important than deleting the commit?
The secret may already be cloned, cached or scraped, so deleting it later does not make it safe. Rotation makes the old value useless.

?? What makes a dynamic secret safer than a static one?
It is created on demand for one workload, expires by itself and can be revoked individually, so a leak has a short window and a clear owner.

?? What is a break-glass account and how should it be protected?
An emergency administrator account for when normal sign-in is down. Use a very long random password kept offline, exclude it from normal conditional access, and alarm on every use.
:::

::: resources
- Docs: [Google Secret Manager documentation](https://cloud.google.com/secret-manager/docs) · storing, versioning and auditing secrets
- Docs: [HashiCorp Vault: leases, renewal and revocation](https://developer.hashicorp.com/vault/docs/concepts/lease) · how dynamic secrets expire
- Article: [OWASP Secrets Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html) · lifecycle, rotation and anti-patterns
- Docs: [SPIFFE overview](https://spiffe.io/docs/latest/spiffe-about/overview/) · workload identity without shared secrets
- Repo: [gitleaks](https://github.com/gitleaks/gitleaks) · open-source secret scanner you can run on your own repositories
- Video: [HashiCorp Vault Tutorial for Beginners](https://www.youtube.com/watch?v=klyAhaklGNU) · what Vault is and how it is used
- Blog: [Krebs on Security](https://krebsonsecurity.com/) · real incidents, many caused by leaked credentials and over-privileged access
:::

## Wrap-up

### Cheat sheet

| Topic | Rule to remember |
|---|---|
| Password storage | Unique salt per user plus Argon2id (or scrypt, bcrypt, PBKDF2 with OWASP work factors); compare in constant time |
| Password policy | Long passphrases, check against breached lists, no forced periodic rotation without cause |
| MFA ranking | Passkey or hardware key, then TOTP, then SMS; push approvals suffer from fatigue attacks |
| Phishing resistance | Only origin-bound credentials (WebAuthn, passkeys) defeat real-time relay |
| Session cookie | `HttpOnly; Secure; SameSite=Lax` (or `Strict`), `__Host-` prefix, idle and absolute timeouts |
| Session fixation | New session id at login and on privilege change; invalidate the old one server-side |
| JWT verification | Pin the algorithm, verify the signature, check `exp`, `iss` and `aud`, fetch keys from a configured JWKS |
| JWT mistakes | `alg: none`, HS/RS key confusion, weak HMAC secret, no revocation plan, secrets in payload |
| OAuth 2.0 vs OIDC | OAuth authorises access to APIs; OIDC adds an ID token and identity |
| Default flow | Authorisation code with PKCE (S256), exact `redirect_uri`, random `state` |
| Machine to machine | Client credentials, or better, platform workload identity instead of stored secrets |
| Deprecated flows | Implicit and resource owner password (see RFC 9700) |
| SAML checks | Signature, audience, destination, time window, `InResponseTo`, replay; use a maintained library |
| Authorisation models | ACL per object, RBAC roles, ABAC attributes, ReBAC relationships |
| Object-level check | Authorise every object access on the server (OWASP API1 BOLA/IDOR) |
| Policy rule | Default deny; decisions in code-reviewed policies (OPA Rego, Cedar) |
| Kerberos | TGT from the KDC, then service tickets sealed with the service's key; clocks must agree |
| Kerberoasting | Crack service-account passwords offline; use gMSA or 25+ random characters, AES only |
| Zero trust | Per-request decision from identity, device and context; no trust from network location |
| Cloud IAM | Dedicated service account per workload, predefined roles at the narrowest resource, groups not users, no keys |
| Workload identity | Federation and attached service accounts give short-lived tokens; restrict pools with attribute conditions |
| Secrets | Secrets manager, short-lived or dynamic credentials, rotate on leak, scan for commits |
| Privileged access | No standing admin; just-in-time elevation with approval, expiry and logging; break-glass accounts alarmed |

### Practice

::: try
**1. Interview task: verify a token safely.** Write `verify(token, key, aud, iss)` for HS256 JWTs using only the Python standard library. It must reject any algorithm other than `HS256`, a bad signature, an expired token, a wrong audience and a wrong issuer, and it must compare signatures in constant time. Test it with a good token and with one token for each failure.
:::

?? A solution to 1

```python
import base64, hashlib, hmac, json, time

def b64(b): return base64.urlsafe_b64encode(b).rstrip(b"=").decode()
def unb64(s): return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))

def make(claims, key, alg="HS256"):
    h = b64(json.dumps({"alg": alg, "typ": "JWT"}, separators=(",", ":")).encode())
    p = b64(json.dumps(claims, separators=(",", ":")).encode())
    sig = hmac.new(key, f"{h}.{p}".encode(), hashlib.sha256).digest() if alg == "HS256" else b""
    return f"{h}.{p}.{b64(sig)}"

def verify(token, key, aud, iss):
    try:
        h, p, s = token.split(".")
        header = json.loads(unb64(h))
    except Exception:
        raise ValueError("malformed")
    if header.get("alg") != "HS256":
        raise ValueError("alg not allowed")
    good = hmac.new(key, f"{h}.{p}".encode(), hashlib.sha256).digest()
    if not hmac.compare_digest(good, unb64(s)):
        raise ValueError("bad signature")
    c = json.loads(unb64(p))
    if c.get("exp", 0) < time.time(): raise ValueError("expired")
    if c.get("aud") != aud: raise ValueError("wrong audience")
    if c.get("iss") != iss: raise ValueError("wrong issuer")
    return c

key = b"k" * 32
base = {"iss": "https://auth.example", "aud": "api", "exp": time.time() + 60, "sub": "u1"}
cases = {"good": make(base, key), "none": make(base, b"", "none"),
         "expired": make(dict(base, exp=1), key), "wrong aud": make(dict(base, aud="other"), key),
         "wrong iss": make(dict(base, iss="https://evil"), key), "wrong key": make(base, b"x" * 32)}
for name, tok in cases.items():
    try: print(f"{name:10} -> ok {verify(tok, key, 'api', 'https://auth.example')['sub']}")
    except ValueError as e: print(f"{name:10} -> rejected: {e}")
```

Run on the author's machine, the output was:

```text
good       -> ok u1
none       -> rejected: alg not allowed
expired    -> rejected: expired
wrong aud  -> rejected: wrong audience
wrong iss  -> rejected: wrong issuer
wrong key  -> rejected: bad signature
```

In an interview, say the order matters: decide the algorithm from configuration before you touch the signature, and trust claims only after the signature passes. Mention that in production you would use a maintained library with the same settings.

::: try
**2. Design the permissions for a data platform.** A company has a BigQuery warehouse with datasets `sales`, `hr` and `marketing`. Analysts should read `sales` and `marketing`; the HR team reads `hr`; a nightly Airflow job loads `sales`; a GitHub Actions workflow deploys the pipeline code. List the principals, the roles, where each is granted, and how each workload authenticates without a key file.
:::

?? An answer to 2
Principals: groups `analysts@`, `hr-team@`; service account `sales-loader@` (for Airflow); service account `deployer@` (for CI). Grants: `analysts@` gets `roles/bigquery.dataViewer` on the datasets `sales` and `marketing` only, and `roles/bigquery.jobUser` on the project; `hr-team@` gets `dataViewer` on `hr` and `jobUser` on the project; `sales-loader@` gets `roles/bigquery.dataEditor` on `sales` and `jobUser` on the project; `deployer@` gets only the deployment roles for the pipeline runtime (for example Composer or Cloud Run deployer roles), not data access. Authentication: the Airflow workers run as `sales-loader@` through an attached service account (Composer environment service account or Workload Identity Federation for GKE), so tokens come from the metadata server; the GitHub workflow uses Workload Identity Federation with an attribute condition naming the exact repository and branch, then impersonates `deployer@`. Add a deny or a separate project for `hr` if a stricter boundary is needed, and remove the basic roles. I did not run these commands against a real project, so this is a design answer, not a tested one.

::: try
**3. Spot the bugs.** The handler below is from a toy invoice API. List every authentication or authorisation flaw, then fix them.

```python
def get_invoice(request):
    token = request.headers["Authorization"].split()[1]
    claims = json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    invoice = db.query("SELECT * FROM invoices WHERE id = " + request.args["id"])
    return invoice
```
:::

?? A solution to 3
Four flaws. (1) The token is decoded but never verified, so anyone can forge claims: verify the signature, algorithm, `exp`, `iss` and `aud` first. (2) `claims` is never used to decide access: after finding the invoice, check that `invoice.customer_id == claims["sub"]` (or that the caller has a role allowing it), otherwise this is broken object-level authorisation. (3) The SQL is built by string concatenation, which allows SQL injection: use a parameterised query (`WHERE id = %s`). (4) It returns the whole row including internal columns: return only the fields the caller needs, and return 401 or 403 (or a 404 for another user's object) rather than crashing on a missing header. This is a code review exercise; I did not run the snippet.

::: try
**4. Explain a login end to end.** A colleague says "we use OAuth, so our JWTs are secure". In five sentences, draw out for them: which flow a web app should use, what PKCE adds, what the ID token and access token are each for, and two checks the API must make on the access token.
:::

?? An answer to 4
A web app should use the authorisation code flow, with PKCE, at an OpenID Connect provider. PKCE binds the code to a secret only the starting client holds, so a stolen code is useless. The ID token tells the *client* who signed in (it checks `iss`, `aud`, `exp` and the `nonce`); the access token is for the *API*, which should not be fed an ID token. The API must verify the signature with the provider's published keys (pinning the algorithm) and check `exp`, `iss` and that `aud` names this API, plus the scope for the endpoint. "Using OAuth" says nothing about whether those checks are done, so the tokens are only as safe as the verifier.

::: try
**5. Write a detection idea.** Choose one of Kerberoasting or service-account-key creation in Google Cloud. Say which log source you would use, what the signal is, and one way it can produce false alarms.
:::

?? An answer to 5
For service-account-key creation: the source is Cloud Audit Logs (admin activity), where creating a key appears as an `iam.serviceAccounts.keys.create` style method call (check the exact method name in your own logs). Alert on any such event outside an approved automation identity, since most organisations should create almost none. False alarms come from legitimate migrations or vendor integrations that still need keys; handle them with an allow-list and an expiry. For Kerberoasting the Windows domain controller event for Kerberos service ticket requests (event id 4769) with RC4 encryption or a burst of distinct SPNs from one user is the usual signal; a backup or monitoring tool that legitimately queries many services is a typical false positive. I have not run these detections, so validate them in a test environment.

### What comes next

You can now explain and test how systems decide who you are and what you may do: stored and phishing-resistant credentials, sessions and tokens, OAuth and OpenID Connect, SAML, permission models, Kerberos, zero trust, cloud IAM and the handling of service secrets. The next section, **Web and application security**, applies this to the code you and your teams actually ship. Broken access control, injection, cross-site scripting, cross-site request forgery and insecure design are the flaws that appear when the checks in this section are missing or in the wrong place, and you will learn how to recognise, demonstrate safely and fix each of them.
