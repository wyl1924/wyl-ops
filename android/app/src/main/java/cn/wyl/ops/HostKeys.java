package cn.wyl.ops;

import com.jcraft.jsch.HostKey;
import com.jcraft.jsch.HostKeyRepository;
import com.jcraft.jsch.UserInfo;

import org.json.JSONArray;
import org.json.JSONObject;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.Collections;
import java.util.Locale;
import java.util.Map;

/** Pin one SHA-256 fingerprint per host/port, even when the server changes key type. */
final class HostKeys implements HostKeyRepository {
    interface Store {
        String read(String address);
        boolean approve(String address, String fingerprint);
        default Map<String, String> listAll() { return Collections.emptyMap(); }
        default void remove(String address) {}
    }

    private final Store store;

    HostKeys(Store store) {
        this.store = store;
    }

    JSONArray listEntries() throws Exception {
        JSONArray arr = new JSONArray();
        int idx = 0;
        for (Map.Entry<String, String> entry : store.listAll().entrySet()) {
            arr.put(new JSONObject()
                    .put("id", entry.getKey())
                    .put("lineIndex", idx++)
                    .put("host", entry.getKey())
                    .put("keyType", "SSH")
                    .put("fingerprint", entry.getValue()));
        }
        return arr;
    }

    JSONArray removeEntry(String id) throws Exception {
        store.remove(id);
        return listEntries();
    }

    @Override
    public synchronized int check(String host, byte[] key) {
        String address = host.toLowerCase(Locale.ROOT);
        String fingerprint;
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(key);
            fingerprint = "SHA256:" + Base64.getEncoder().withoutPadding().encodeToString(hash);
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
        String known = store.read(address);
        if (known == null) return store.approve(address, fingerprint) ? OK : NOT_INCLUDED;
        return known.equals(fingerprint) ? OK : CHANGED;
    }

    // StrictHostKeyChecking=yes never inserts, removes or consults alternative CA entries.
    @Override public HostKey[] getHostKey() { return new HostKey[0]; }
    @Override public HostKey[] getHostKey(String host, String type) { return getHostKey(); }
    @Override public String getKnownHostsRepositoryID() { return "wyl-ops"; }
    @Override public void add(HostKey hostkey, UserInfo ui) { throw new UnsupportedOperationException(); }
    @Override public void remove(String host, String type) { throw new UnsupportedOperationException(); }
    @Override public void remove(String host, String type, byte[] key) { throw new UnsupportedOperationException(); }
}
