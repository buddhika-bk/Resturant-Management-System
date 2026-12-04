package com.mintpos

import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.os.SystemClock
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.ReadableType
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import java.security.KeyFactory
import java.security.KeyStore
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.UUID
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class RegisterModule(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
    private val executor = Executors.newSingleThreadExecutor()
    private val database = object : SQLiteOpenHelper(context, "register.sqlite3", null, 1) {
        override fun onCreate(db: SQLiteDatabase) = Unit
        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit
        override fun onConfigure(db: SQLiteDatabase) {
            db.setForeignKeyConstraintsEnabled(true)
        }
    }

    override fun getName() = "MintRegister"

    override fun invalidate() {
        executor.execute { database.close() }
        executor.shutdown()
        super.invalidate()
    }

    private fun run(promise: Promise, block: () -> Any?) {
        executor.execute {
            try {
                promise.resolve(block())
            } catch (error: Exception) {
                promise.reject("REGISTER_NATIVE", error)
            }
        }
    }

    @ReactMethod
    fun query(sql: String, args: ReadableArray, promise: Promise) = run(promise) {
        val bindings = Array(args.size()) { index ->
            when (args.getType(index)) {
                ReadableType.Number -> args.getDouble(index).toLong().toString()
                ReadableType.String -> args.getString(index)!!
                else -> error("Unsupported query argument")
            }
        }
        val rows = Arguments.createArray()
        database.readableDatabase.rawQuery(sql, bindings).use { cursor ->
            while (cursor.moveToNext()) {
                val row = Arguments.createMap()
                for (index in 0 until cursor.columnCount) {
                    val key = cursor.getColumnName(index)
                    when (cursor.getType(index)) {
                        Cursor.FIELD_TYPE_INTEGER -> row.putDouble(key, cursor.getLong(index).toDouble())
                        Cursor.FIELD_TYPE_FLOAT -> row.putDouble(key, cursor.getDouble(index))
                        Cursor.FIELD_TYPE_STRING -> row.putString(key, cursor.getString(index))
                        Cursor.FIELD_TYPE_NULL -> row.putNull(key)
                        else -> error("Unsupported SQLite column type")
                    }
                }
                rows.pushMap(row)
            }
        }
        rows
    }

    @ReactMethod
    fun commit(statements: ReadableArray, promise: Promise) = run(promise) {
        val connection = database.writableDatabase
        connection.beginTransaction()
        try {
            for (index in 0 until statements.size()) {
                val statement = statements.getMap(index)!!
                val args = statement.getArray("args")!!
                connection.compileStatement(statement.getString("sql")!!).use { command ->
                    for (arg in 0 until args.size()) {
                        val binding = arg + 1
                        when (args.getType(arg)) {
                            ReadableType.Null -> command.bindNull(binding)
                            ReadableType.Number -> command.bindLong(binding, args.getDouble(arg).toLong())
                            ReadableType.String -> command.bindString(binding, args.getString(arg)!!)
                            else -> error("Unsupported statement argument")
                        }
                    }
                    command.execute()
                }
            }
            connection.setTransactionSuccessful()
        } finally {
            connection.endTransaction()
        }
        null
    }

    private fun preferences() = context.getSharedPreferences("mint_register_secrets", Context.MODE_PRIVATE)

    private fun deviceKey(): SecretKey {
        val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val alias = "MintRegisterStorage"
        (keyStore.getKey(alias, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
        }.generateKey()
    }

    @ReactMethod
    fun secureRead(key: String, promise: Promise) = run(promise) {
        val value = preferences().getString(key, null) ?: return@run null
        val (iv, content) = value.split('.', limit = 2)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, deviceKey(), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
        cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
        cipher.doFinal(Base64.decode(content, Base64.NO_WRAP)).toString(Charsets.UTF_8)
    }

    @ReactMethod
    fun secureWrite(key: String, value: String?, promise: Promise) = run(promise) {
        val editor = preferences().edit()
        if (value == null) {
            editor.remove(key)
        } else {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, deviceKey())
            cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
            val iv = Base64.encodeToString(cipher.iv, Base64.NO_WRAP)
            val encrypted = Base64.encodeToString(cipher.doFinal(value.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
            editor.putString(key, "$iv.$encrypted")
        }
        check(editor.commit()) { "Android could not save the register credentials" }
        null
    }

    @ReactMethod
    fun verifyLease(token: String, pem: String, promise: Promise) = run(promise) {
        val parts = token.split('.')
        require(parts.size == 3 && token.length <= 16384) { "Invalid offline authorization" }
        val encoding = Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING
        val header = org.json.JSONObject(Base64.decode(parts[0], encoding).toString(Charsets.UTF_8))
        require(header.optString("alg") == "RS256") { "Unsupported offline authorization algorithm" }
        val keyBytes = Base64.decode(pem.replace("-----BEGIN PUBLIC KEY-----", "")
            .replace("-----END PUBLIC KEY-----", "").filterNot(Char::isWhitespace), Base64.DEFAULT)
        val publicKey = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(keyBytes))
        val signature = Signature.getInstance("SHA256withRSA")
        signature.initVerify(publicKey)
        signature.update("${parts[0]}.${parts[1]}".toByteArray(Charsets.UTF_8))
        require(signature.verify(Base64.decode(parts[2], encoding))) { "Invalid offline authorization signature" }
        Base64.decode(parts[1], encoding).toString(Charsets.UTF_8)
    }

    @ReactMethod
    fun clock(promise: Promise) = run(promise) {
        Arguments.createMap().apply {
            putInt("boot", Settings.Global.getInt(context.contentResolver, Settings.Global.BOOT_COUNT, -1))
            putDouble("elapsed", SystemClock.elapsedRealtime().toDouble())
        }
    }

    @ReactMethod
    fun uuid(promise: Promise) = promise.resolve(UUID.randomUUID().toString())

    @ReactMethod
    fun scanBarcode(promise: Promise) {
        val activity = context.currentActivity
        if (activity == null) {
            promise.reject("REGISTER_SCAN", "Open the catalogue to scan a barcode")
            return
        }
        activity.runOnUiThread {
            try {
                val options = GmsBarcodeScannerOptions.Builder().enableAutoZoom().build()
                GmsBarcodeScanning.getClient(activity, options).startScan()
                    .addOnSuccessListener { barcode -> promise.resolve(barcode.rawValue) }
                    .addOnCanceledListener { promise.resolve(null) }
                    .addOnFailureListener { error -> promise.reject("REGISTER_SCAN", error) }
            } catch (error: Exception) {
                promise.reject("REGISTER_SCAN", error)
            }
        }
    }

    @ReactMethod
    fun printReceipt(html: String, title: String, promise: Promise) {
        val activity = context.currentActivity
        if (activity == null) {
            promise.reject("REGISTER_PRINT", "Open the receipt screen to print")
            return
        }
        activity.runOnUiThread {
            val view = WebView(activity)
            view.webViewClient = object : WebViewClient() {
                override fun onPageFinished(webView: WebView, url: String?) {
                    webView.webViewClient = WebViewClient()
                    try {
                        val adapter = webView.createPrintDocumentAdapter(title)
                        val printManager = activity.getSystemService(Context.PRINT_SERVICE) as PrintManager
                        printManager.print(title, adapter, PrintAttributes.Builder().build())
                        promise.resolve(null)
                    } catch (error: Exception) {
                        webView.destroy()
                        promise.reject("REGISTER_PRINT", error)
                    }
                }
            }
            view.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
        }
    }
}
