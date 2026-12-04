# MintPOS Android Register

MintPOS Register is the React Native Android cashier app for the Laravel POS API. It uses Android SQLite for the offline catalogue, sale records, cash session snapshots and sync queue. The Android Keystore protects session credentials and the pinned lease verification key.

## Run locally

Install Node.js 22.11 or newer, JDK 17 or a compatible newer JDK, Android SDK 36, build tools 36.0.0, and Android NDK 27.1.12297006. Start the seeded Laravel API and an emulator or Android device running API 24 or newer. Run these commands in `mobile` in two terminals.

```powershell
npm ci
npm start
```

```powershell
npm run android
```

The emulator API address is `http://10.0.2.2:8000`. The debug app can fill the demo cashier credentials and `mint-register-01` device ID. For a business device, create its device record in Business Admin, then sign in with the registered UUID and an authorized cashier. A USB-connected Android device can reach the development server after `adb reverse tcp:8000 tcp:8000` using `http://127.0.0.1:8000`. Run `adb reverse tcp:8081 tcp:8081` if Metro is unavailable on the USB-connected device.

## Register workflow

1. Sign in and open a cash session while connected.
2. Search products and services or scan a barcode. A HID scanner can type into the search field and submit the code with Enter. Camera scanning uses Google Play services and can download its scanner module on first use. [Google Code Scanner documentation](https://developers.google.com/ml-kit/vision/barcode-scanning/code-scanner)
3. Review the cart, set line discounts, and enter cash, card or bank amounts. The register records payment references and computes cash change in cents.
4. Complete the sale. With a valid signed lease, one local transaction saves the sale, lines, payments, stock movements and stable upload batch. The receipt is available immediately. With an online-only subscription, the receipt becomes printable after cloud confirmation.
5. Open History to review pending, synced, conflicted and rejected sales. The register retries pending records in the foreground, on app resume and on demand via the status button. Receipts can be printed through Android's print service or saved as PDFs.
6. Reconnect before recording cash movements or closing the drawer. The register uploads pending sales before reconciling closeout against the server's expected cash balance.

Manage your shop logo and colors in the web workspace settings. The Android register refreshes branding at sign-in and during sync. The last synchronized branding is available offline. A shop logo appears in the register and on receipts. Custom solid or gradient colors are available on paid subscriptions.

Offline authorization is scoped to the active cashier, business, store and registered device. An expired lease or a reboot requires online reauthorization. Previously recorded transactions stay on the device for recovery. Disabling automatic Android app backups helps protect locally stored records. Deployments requiring database-level encryption should add an approved encrypted SQLite build.

## Build and verify

```powershell
npm run typecheck
cd android
.\gradlew.bat :app:assembleDebug '-PreactNativeArchitectures=x86_64,arm64-v8a'
```

The debug APK is generated under `android/app/build/outputs/apk/debug` and uses Metro for JavaScript. Supply your release signing configuration for production builds. Release builds require an HTTPS API origin. Printer services, barcode scanners and cash-drawer hardware should be verified on the supported Android models. Cash-drawer reconciliation is implemented in software. Direct printer-port drawer triggers require a hardware integration.
