# Signing the TV app

Android only installs an update over an installed app if both are signed with the **same key**. KidsMode keeps one private key and uses it for every build.

## How it works

GitHub Actions builds the APK (`.github/workflows/android.yml`) and signs it with a key kept in four **repository secrets** (Settings → Secrets and variables → Actions):

| Secret | What it is |
|---|---|
| `KEYSTORE_BASE64` | the keystore file (`.jks`), encoded as one line of base64 |
| `KEYSTORE_PASSWORD` | the keystore password |
| `KEY_ALIAS` | `kidsmode` |
| `KEY_PASSWORD` | the key password (same as the keystore password) |

Secrets are encrypted, hidden in logs, and not given to workflows from forks. The workflow decodes the keystore, signs, checks the signature and deletes the file.

- **Without the secrets** the workflow still builds, signed with a throwaway debug key, and does **not** publish it. That way a debug-signed APK never reaches the TV, which would block later updates.
- **The keystore is never committed** (`*.jks` and `*.keystore` are in `.gitignore`).

## Make a new key

```
keytool -genkeypair -v -storetype PKCS12 -keystore kidsmode-release.jks -alias kidsmode -keyalg RSA -keysize 2048 -validity 10000
```

Then encode it for the secret:

- Windows: `powershell -NoProfile -Command "[Convert]::ToBase64String([IO.File]::ReadAllBytes('kidsmode-release.jks')) | Set-Clipboard"`
- Linux/macOS: `base64 -w0 kidsmode-release.jks`

## Back it up

Keep a copy of the keystore and its password somewhere safe. If the key is lost or replaced, the TV must uninstall the app and install the new one (the pairing is saved in the page, so you only pair again).
