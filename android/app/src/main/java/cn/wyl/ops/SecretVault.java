package cn.wyl.ops;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.Base64;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Hardware-backed Android Keystore AES-256-GCM vault for optional saved SSH secrets,
 * with a pure in-memory store for JVM unit tests.
 */
final class SecretVault {
    private static final String KEY_ALIAS = "cn.wyl.ops.secret_vault_v1";
    private final SharedPreferences prefs;
    private final Map<String, String> memoryFallback = new ConcurrentHashMap<>();

    SecretVault(SharedPreferences prefs) {
        this.prefs = prefs;
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) {
            return (SecretKey) ks.getKey(KEY_ALIAS, null);
        }
        KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return gen.generateKey();
    }

    JSONObject save(String profileId, String secret) throws Exception {
        if (profileId == null || profileId.trim().isEmpty()) throw new IllegalArgumentException("无效的主机标识");
        if (secret == null || secret.isEmpty()) throw new IllegalArgumentException("凭据不能为空");
        String id = profileId.trim();
        if (prefs == null) {
            memoryFallback.put(id, secret);
            return new JSONObject().put("saved", true);
        }
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
        byte[] iv = cipher.getIV();
        byte[] enc = cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8));
        String encoded = Base64.getEncoder().encodeToString(iv) + ":" + Base64.getEncoder().encodeToString(enc);
        prefs.edit().putString(id, encoded).apply();
        return new JSONObject().put("saved", true);
    }

    String get(String profileId) {
        if (profileId == null || profileId.trim().isEmpty()) return null;
        String id = profileId.trim();
        if (prefs == null) return memoryFallback.get(id);
        String encoded = prefs.getString(id, null);
        if (encoded == null) return null;
        int sep = encoded.indexOf(':');
        if (sep <= 0) return null;
        try {
            byte[] iv = Base64.getDecoder().decode(encoded.substring(0, sep));
            byte[] enc = Base64.getDecoder().decode(encoded.substring(sep + 1));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), new GCMParameterSpec(128, iv));
            return new String(cipher.doFinal(enc), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }

    JSONObject remove(String profileId) throws Exception {
        if (profileId != null && !profileId.trim().isEmpty()) {
            String id = profileId.trim();
            if (prefs == null) memoryFallback.remove(id);
            else prefs.edit().remove(id).apply();
        }
        return new JSONObject().put("removed", true);
    }

    JSONObject clearAll() throws Exception {
        if (prefs == null) memoryFallback.clear();
        else prefs.edit().clear().apply();
        return new JSONObject().put("cleared", true);
    }

    JSONObject status() throws Exception {
        JSONArray ids = new JSONArray();
        if (prefs == null) {
            for (String k : memoryFallback.keySet()) ids.put(k);
        } else {
            for (String k : prefs.getAll().keySet()) ids.put(k);
        }
        return new JSONObject()
                .put("backend", prefs == null ? "JVM 测试内存保险库" : "Android Keystore (AES-256-GCM)")
                .put("count", ids.length())
                .put("ids", ids);
    }
}
