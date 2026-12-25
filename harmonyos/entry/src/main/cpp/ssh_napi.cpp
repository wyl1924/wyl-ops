#include <napi/native_api.h>
#include "zip_guard.h"
#include <arpa/inet.h>
#include <netdb.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>
#include <algorithm>
#include <atomic>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <fcntl.h>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <vector>

#ifdef WYL_HAS_LIBSSH2
#include <openssl/rand.h>
#include <libssh2.h>
#include <libssh2_sftp.h>
#endif

namespace {

std::string getStringArg(napi_env env, napi_value val) {
    size_t len = 0;
    napi_get_value_string_utf8(env, val, nullptr, 0, &len);
    std::string out(len, '\0');
    if (len > 0) napi_get_value_string_utf8(env, val, out.data(), len + 1, &len);
    return out;
}

int32_t getIntArg(napi_env env, napi_value val) {
    int32_t out = 0;
    napi_get_value_int32(env, val, &out);
    return out;
}

bool getBoolArg(napi_env env, napi_value val) {
    bool out = false;
    napi_get_value_bool(env, val, &out);
    return out;
}

napi_value throwJsError(napi_env env, const char* msg) {
    napi_throw_error(env, nullptr, msg);
    return nullptr;
}

#ifdef WYL_HAS_LIBSSH2
struct SshHandle {
    int sock = -1;
    LIBSSH2_SESSION* session = nullptr;
    LIBSSH2_CHANNEL* shell = nullptr;
    std::atomic<bool> closed{false};
    std::thread readerThread;
    napi_threadsafe_function onDataTsfn = nullptr;
    napi_threadsafe_function onExitTsfn = nullptr;
    std::mutex mtx;
};

std::mutex gSessionsMtx;
std::unordered_map<std::string, std::shared_ptr<SshHandle>> gSessions;

std::shared_ptr<SshHandle> findSession(const std::string& sid) {
    std::lock_guard<std::mutex> lk(gSessionsMtx);
    auto it = gSessions.find(sid);
    return it == gSessions.end() ? nullptr : it->second;
}

void callStringJsCb(napi_env env, napi_value jsCb, void*, void* data) {
    auto* payload = static_cast<std::string*>(data);
    if (env && jsCb && payload) {
        napi_value arg = nullptr;
        napi_create_string_utf8(env, payload->c_str(), payload->size(), &arg);
        napi_value undef = nullptr;
        napi_get_undefined(env, &undef);
        napi_call_function(env, undef, jsCb, 1, &arg, nullptr);
    }
    delete payload;
}

int tcpConnect(const std::string& host, int port, int timeoutSec) {
    struct addrinfo hints {};
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;
    struct addrinfo* res = nullptr;
    std::string portStr = std::to_string(port);
    if (getaddrinfo(host.c_str(), portStr.c_str(), &hints, &res) != 0 || !res) return -1;
    int sock = -1;
    for (auto* p = res; p; p = p->ai_next) {
        sock = socket(p->ai_family, p->ai_socktype, p->ai_protocol);
        if (sock < 0) continue;
        struct timeval tv { timeoutSec > 0 ? timeoutSec : 15, 0 };
        setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
        setsockopt(sock, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));
        if (::connect(sock, p->ai_addr, p->ai_addrlen) == 0) break;
        ::close(sock);
        sock = -1;
    }
    freeaddrinfo(res);
    return sock;
}
#endif

napi_value IsLibssh2Ready(napi_env env, napi_callback_info) {
    napi_value out;
#ifdef WYL_HAS_LIBSSH2
    napi_get_boolean(env, true, &out);
#else
    napi_get_boolean(env, false, &out);
#endif
    return out;
}

napi_value Version(napi_env env, napi_callback_info) {
    napi_value out;
#ifdef WYL_HAS_LIBSSH2
    const char* v = libssh2_version(0);
    napi_create_string_utf8(env, v ? v : "libssh2", NAPI_AUTO_LENGTH, &out);
#else
    napi_create_string_utf8(env, "NAPI-ready (awaiting libssh2.a)", NAPI_AUTO_LENGTH, &out);
#endif
    return out;
}

napi_value ProbeHostKey(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    std::string host = getStringArg(env, args[0]);
    int port = getIntArg(env, args[1]);
    int timeoutSec = argc > 2 ? std::clamp(getIntArg(env, args[2]), 1, 300) : 15;

    int sock = tcpConnect(host, port, timeoutSec);
    if (sock < 0) return throwJsError(env, "无法连接到目标 SSH 服务器端口");
    LIBSSH2_SESSION* sess = libssh2_session_init();
    if (sess) libssh2_session_set_timeout(sess, timeoutSec * 1000L);
    if (!sess || libssh2_session_handshake(sess, sock) != 0) {
        if (sess) libssh2_session_free(sess);
        ::close(sock);
        return throwJsError(env, "SSH 握手失败，无法读取主机公钥");
    }
    size_t keyLen = 0;
    int keyType = 0;
    const char* keyBytes = libssh2_session_hostkey(sess, &keyLen, &keyType);
    std::vector<uint8_t> copy;
    if (keyBytes && keyLen > 0) copy.assign(keyBytes, keyBytes + keyLen);
    libssh2_session_disconnect(sess, "probe-done");
    libssh2_session_free(sess);
    ::close(sock);
    if (copy.empty()) return throwJsError(env, "未能获取服务器主机公钥");

    void* dataPtr = nullptr;
    napi_value ab = nullptr;
    napi_create_arraybuffer(env, copy.size(), &dataPtr, &ab);
    memcpy(dataPtr, copy.data(), copy.size());
    napi_value ta = nullptr;
    napi_create_typedarray(env, napi_uint8_array, copy.size(), ab, 0, &ta);
    return ta;
#else
    (void)info;
    return throwJsError(env, "当前 HarmonyOS 构建尚未放入 libssh2 静态库（third_party/libssh2/arm64-v8a/lib/libssh2.a）");
#endif
}

napi_value Connect(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 9;
    napi_value args[9] = {};
    napi_typedarray_type keyType;
    size_t expectedLength = 0;
    void* expectedData = nullptr;
    if (napi_get_cb_info(env, info, &argc, args, nullptr, nullptr) != napi_ok || argc != 9 ||
        napi_get_typedarray_info(env, args[8], &keyType, &expectedLength, &expectedData, nullptr, nullptr) != napi_ok ||
        keyType != napi_uint8_array || !expectedData || expectedLength == 0) {
        return throwJsError(env, "缺少已核验的 SSH 主机公钥，连接已取消");
    }
    const std::string expectedKey(static_cast<const char*>(expectedData), expectedLength);
    std::string sid = getStringArg(env, args[0]);
    std::string host = getStringArg(env, args[1]);
    int port = getIntArg(env, args[2]);
    std::string user = getStringArg(env, args[3]);
    std::string auth = getStringArg(env, args[4]);
    std::string keyPath = getStringArg(env, args[5]);
    int timeoutSec = std::clamp(getIntArg(env, args[7]), 1, 300);

    int sock = tcpConnect(host, port, timeoutSec);
    if (sock < 0) return throwJsError(env, "无法连接到 SSH 主机");
    LIBSSH2_SESSION* sess = libssh2_session_init();
    if (sess) libssh2_session_set_timeout(sess, timeoutSec * 1000L);
    if (!sess || libssh2_session_handshake(sess, sock) != 0) {
        if (sess) libssh2_session_free(sess);
        ::close(sock);
        return throwJsError(env, "SSH 协议握手失败");
    }
    // The probe and authentication use separate connections. Only authenticate the approved host.
    size_t actualLength = 0;
    int actualType = 0;
    const char* actualKey = libssh2_session_hostkey(sess, &actualLength, &actualType);
    if (!actualKey || actualLength != expectedKey.size() ||
        std::memcmp(actualKey, expectedKey.data(), actualLength) != 0) {
        libssh2_session_disconnect(sess, "host-key-mismatch");
        libssh2_session_free(sess);
        ::close(sock);
        return throwJsError(env, "SSH 主机公钥与已核验的公钥不一致，已在认证前停止连接");
    }
    libssh2_keepalive_config(sess, 1, 30);
    std::string secret = getStringArg(env, args[6]);
    int rc = -1;
    if (auth == "key") {
        rc = libssh2_userauth_publickey_fromfile(sess, user.c_str(), nullptr, keyPath.c_str(), secret.empty() ? nullptr : secret.c_str());
    } else {
        rc = libssh2_userauth_password(sess, user.c_str(), secret.c_str());
    }
    if (rc != 0) {
        libssh2_session_disconnect(sess, "auth-failed");
        libssh2_session_free(sess);
        ::close(sock);
        return throwJsError(env, "SSH 身份认证失败，请核对用户名、密码或私钥口令");
    }
    auto handle = std::make_shared<SshHandle>();
    handle->sock = sock;
    handle->session = sess;
    {
        std::lock_guard<std::mutex> lk(gSessionsMtx);
        gSessions[sid] = handle;
    }
    napi_value undef;
    napi_get_undefined(env, &undef);
    return undef;
#else
    (void)info;
    return throwJsError(env, "请先放置 HarmonyOS libssh2 静态库后重新编译 HAP");
#endif
}

napi_value StartShell(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 5;
    napi_value args[5];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    if (h->readerThread.joinable()) return throwJsError(env, "当前 SSH 会话已启动终端");
    int cols = getIntArg(env, args[1]);
    int rows = getIntArg(env, args[2]);

    napi_value resName = nullptr;
    napi_create_string_utf8(env, "wyl_ssh_shell", NAPI_AUTO_LENGTH, &resName);
    napi_create_threadsafe_function(env, args[3], nullptr, resName, 0, 1, nullptr, nullptr, nullptr, callStringJsCb, &h->onDataTsfn);
    napi_create_threadsafe_function(env, args[4], nullptr, resName, 0, 1, nullptr, nullptr, nullptr, callStringJsCb, &h->onExitTsfn);

    {
        std::lock_guard<std::mutex> lk(h->mtx);
        LIBSSH2_CHANNEL* ch = libssh2_channel_open_session(h->session);
        if (!ch) return throwJsError(env, "无法打开 SSH Shell 通道");
        if (libssh2_channel_request_pty_ex(ch, "xterm-256color", 14, nullptr, 0, cols, rows, 0, 0) != 0 ||
            libssh2_channel_shell(ch) != 0) {
            libssh2_channel_free(ch);
            return throwJsError(env, "无法启动远端 PTY Shell");
        }
        h->shell = ch;
    }

    h->readerThread = std::thread([h]() {
        char buf[8192];
        while (!h->closed.load()) {
            ssize_t n = 0;
            bool eof = false;
            {
                std::lock_guard<std::mutex> lk(h->mtx);
                if (!h->shell) break;
                // Blocking mode applies to the entire session, including SFTP and exec channels.
                libssh2_session_set_blocking(h->session, 0);
                n = libssh2_channel_read(h->shell, buf, sizeof(buf));
                libssh2_session_set_blocking(h->session, 1);
                if (n == 0 && libssh2_channel_eof(h->shell)) eof = true;
            }
            if (n > 0 && h->onDataTsfn) {
                napi_call_threadsafe_function(h->onDataTsfn, new std::string(buf, static_cast<size_t>(n)), napi_tsfn_nonblocking);
            } else if (eof || (n < 0 && n != LIBSSH2_ERROR_EAGAIN)) {
                break;
            } else {
                usleep(12000);
            }
        }
        if (h->onExitTsfn) {
            napi_call_threadsafe_function(h->onExitTsfn, new std::string("远端终端已关闭"), napi_tsfn_nonblocking);
        }
    });
    napi_value undef;
    napi_get_undefined(env, &undef);
    return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库以启用原生交互终端");
#endif
}

napi_value Write(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string data = getStringArg(env, args[1]);
    std::lock_guard<std::mutex> lk(h->mtx);
    if (h->shell && !data.empty()) {
        libssh2_channel_write(h->shell, data.data(), data.size());
    }
    napi_value undef;
    napi_get_undefined(env, &undef);
    return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库");
#endif
}

napi_value Resize(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (h) {
        int cols = getIntArg(env, args[1]);
        int rows = getIntArg(env, args[2]);
        std::lock_guard<std::mutex> lk(h->mtx);
        if (h->shell) libssh2_channel_request_pty_size(h->shell, cols, rows);
    }
#else
    (void)info;
#endif
    napi_value undef;
    napi_get_undefined(env, &undef);
    return undef;
}

napi_value Exec(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string cmd = getStringArg(env, args[1]);

    std::string outStr, errStr;
    int exitCode = -1;
    {
        std::lock_guard<std::mutex> lk(h->mtx);
        LIBSSH2_CHANNEL* ch = libssh2_channel_open_session(h->session);
        if (!ch) return throwJsError(env, "无法打开 SSH Exec 通道");
        libssh2_channel_set_blocking(ch, 1);
        if (libssh2_channel_exec(ch, cmd.c_str()) != 0) {
            libssh2_channel_free(ch);
            return throwJsError(env, "远端命令执行启动失败");
        }
        char buf[8192];
        ssize_t n;
        while ((n = libssh2_channel_read(ch, buf, sizeof(buf))) > 0) {
            outStr.append(buf, static_cast<size_t>(n));
            if (outStr.size() > 4 * 1024 * 1024) break;
        }
        while ((n = libssh2_channel_read_stderr(ch, buf, sizeof(buf))) > 0) {
            errStr.append(buf, static_cast<size_t>(n));
            if (errStr.size() > 65536) break;
        }
        libssh2_channel_close(ch);
        exitCode = libssh2_channel_get_exit_status(ch);
        libssh2_channel_free(ch);
    }

    napi_value res, vOut, vErr, vCode;
    napi_create_object(env, &res);
    napi_create_string_utf8(env, outStr.c_str(), outStr.size(), &vOut);
    napi_create_string_utf8(env, errStr.c_str(), errStr.size(), &vErr);
    napi_create_int32(env, exitCode, &vCode);
    napi_set_named_property(env, res, "stdout", vOut);
    napi_set_named_property(env, res, "stderr", vErr);
    napi_set_named_property(env, res, "code", vCode);
    return res;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库以执行远端命令");
#endif
}

napi_value CheckZip(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    if (argc != 1 || !wyl::safeZip(getStringArg(env, args[0]))) {
        return throwJsError(env, "ZIP 损坏或包含不支持的分卷、加密、ZIP64、特殊文件或路径");
    }
    napi_value undef; napi_get_undefined(env, &undef); return undef;
}

napi_value SftpList(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string dirPath = getStringArg(env, args[1]);
    if (dirPath.empty()) dirPath = ".";

    napi_value resultObj, pathVal, entriesArr;
    napi_create_object(env, &resultObj);
    napi_create_array(env, &entriesArr);

    std::lock_guard<std::mutex> lk(h->mtx);
    LIBSSH2_SFTP* sftp = libssh2_sftp_init(h->session);
    if (!sftp) return throwJsError(env, "无法初始化 SFTP 子系统");
    char realBuf[16385] = {0};
    int rlen = libssh2_sftp_realpath(sftp, dirPath.c_str(), realBuf, sizeof(realBuf) - 1);
    if (rlen <= 0 || rlen >= sizeof(realBuf) - 1) {
        libssh2_sftp_shutdown(sftp);
        return throwJsError(env, "无法解析远端目录");
    }
    std::string resolved(realBuf, static_cast<size_t>(rlen));
    LIBSSH2_SFTP_HANDLE* dh = libssh2_sftp_opendir(sftp, resolved.c_str());
    if (!dh) {
        libssh2_sftp_shutdown(sftp);
        return throwJsError(env, "无法打开远端目录（不存在或无权限）");
    }
    char nameBuf[4096];
    LIBSSH2_SFTP_ATTRIBUTES attrs;
    uint32_t idx = 0;
    int count;
    for (;;) {
        attrs = {};
        count = libssh2_sftp_readdir(dh, nameBuf, sizeof(nameBuf), &attrs);
        if (count <= 0) break;
        std::string name(nameBuf, static_cast<size_t>(count));
        if (name == "." || name == "..") continue;
        if (idx >= 50000 || name.find('/') != std::string::npos || name.find('\0') != std::string::npos) {
            count = -1;
            break;
        }
        const char* typeStr = LIBSSH2_SFTP_S_ISDIR(attrs.permissions) ? "dir" : LIBSSH2_SFTP_S_ISREG(attrs.permissions) ? "file" : "link";
        char modeBuf[16];
        snprintf(modeBuf, sizeof(modeBuf), "%04o", static_cast<unsigned>(attrs.permissions & 07777));
        napi_value item, vName, vType, vSize, vMode, vMtime;
        napi_create_object(env, &item);
        napi_create_string_utf8(env, name.c_str(), name.size(), &vName);
        napi_create_string_utf8(env, typeStr, NAPI_AUTO_LENGTH, &vType);
        napi_create_int64(env, static_cast<int64_t>(attrs.filesize), &vSize);
        napi_create_string_utf8(env, modeBuf, NAPI_AUTO_LENGTH, &vMode);
        napi_create_int64(env, static_cast<int64_t>(attrs.mtime), &vMtime);
        napi_set_named_property(env, item, "name", vName);
        napi_set_named_property(env, item, "type", vType);
        napi_set_named_property(env, item, "size", vSize);
        napi_set_named_property(env, item, "mode", vMode);
        napi_set_named_property(env, item, "mtime", vMtime);
        napi_set_element(env, entriesArr, idx++, item);
    }
    int closeResult = libssh2_sftp_closedir(dh);
    libssh2_sftp_shutdown(sftp);
    if (count < 0 || closeResult != 0) return throwJsError(env, "远端目录读取失败、包含无效名称或超过 50000 项");

    napi_create_string_utf8(env, resolved.c_str(), resolved.size(), &pathVal);
    napi_set_named_property(env, resultObj, "path", pathVal);
    napi_set_named_property(env, resultObj, "entries", entriesArr);
    return resultObj;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库以浏览 SFTP 目录");
#endif
}

napi_value SftpMkdir(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 2;
    napi_value args[2];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string p = getStringArg(env, args[1]);
    std::lock_guard<std::mutex> lk(h->mtx);
    LIBSSH2_SFTP* sftp = libssh2_sftp_init(h->session);
    if (!sftp) return throwJsError(env, "SFTP 初始化失败");
    int rc = libssh2_sftp_mkdir(sftp, p.c_str(), 0755);
    libssh2_sftp_shutdown(sftp);
    if (rc != 0) return throwJsError(env, "创建远端目录失败");
    napi_value undef; napi_get_undefined(env, &undef); return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库");
#endif
}

napi_value SftpRename(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string from = getStringArg(env, args[1]);
    std::string to = getStringArg(env, args[2]);
    std::lock_guard<std::mutex> lk(h->mtx);
    LIBSSH2_SFTP* sftp = libssh2_sftp_init(h->session);
    if (!sftp) return throwJsError(env, "SFTP 初始化失败");
    int rc = libssh2_sftp_rename(sftp, from.c_str(), to.c_str());
    libssh2_sftp_shutdown(sftp);
    if (rc != 0) return throwJsError(env, "重命名远端文件失败");
    napi_value undef; napi_get_undefined(env, &undef); return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库");
#endif
}

napi_value SftpRemove(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string p = getStringArg(env, args[1]);
    bool isDir = getBoolArg(env, args[2]);
    std::lock_guard<std::mutex> lk(h->mtx);
    LIBSSH2_SFTP* sftp = libssh2_sftp_init(h->session);
    if (!sftp) return throwJsError(env, "SFTP 初始化失败");
    int rc = isDir ? libssh2_sftp_rmdir(sftp, p.c_str()) : libssh2_sftp_unlink(sftp, p.c_str());
    libssh2_sftp_shutdown(sftp);
    if (rc != 0) return throwJsError(env, "删除远端路径失败");
    napi_value undef; napi_get_undefined(env, &undef); return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库");
#endif
}

napi_value SftpUpload(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 4;
    napi_value args[4];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string localPath = getStringArg(env, args[1]);
    std::string remotePath = getStringArg(env, args[2]);
    std::string conflict = getStringArg(env, args[3]);

    struct stat local{};
    if (::lstat(localPath.c_str(), &local) != 0 || !S_ISREG(local.st_mode)) {
        return throwJsError(env, "只能上传普通文件");
    }
    std::ifstream in(localPath, std::ios::binary);
    if (!in) return throwJsError(env, "无法读取本地待上传文件");

    std::lock_guard<std::mutex> lk(h->mtx);
    auto sftp = std::unique_ptr<LIBSSH2_SFTP, decltype(&libssh2_sftp_shutdown)>(
        libssh2_sftp_init(h->session), libssh2_sftp_shutdown);
    if (!sftp) return throwJsError(env, "SFTP 初始化失败");
    LIBSSH2_SFTP_ATTRIBUTES old{};
    bool exists = libssh2_sftp_lstat(sftp.get(), remotePath.c_str(), &old) == 0;
    if (exists && !LIBSSH2_SFTP_S_ISREG(old.permissions)) return throwJsError(env, "目标不是普通文件，已阻止覆盖");
    if (exists && conflict != "overwrite") return throwJsError(env, "远端已存在同名文件");
    if (!exists && libssh2_sftp_last_error(sftp.get()) != LIBSSH2_FX_NO_SUCH_FILE) {
        return throwJsError(env, "无法检查远端目标");
    }

    // Commit only a successfully closed file. A failed replace leaves the prior file intact.
    unsigned char random[16];
    if (RAND_bytes(random, sizeof(random)) != 1) return throwJsError(env, "无法创建临时文件名");
    std::string temp = remotePath.substr(0, remotePath.rfind('/') + 1) + ".wyl-";
    for (auto byte : random) {
        char hex[3];
        snprintf(hex, sizeof(hex), "%02x", byte);
        temp += hex;
    }
    temp += ".part";
    const auto flags = LIBSSH2_FXF_WRITE | LIBSSH2_FXF_CREAT | LIBSSH2_FXF_EXCL;
    auto* fh = libssh2_sftp_open(sftp.get(), temp.c_str(), flags, 0600);
    if (!fh) return throwJsError(env, "无法创建远端临时文件");
    char buf[65536];
    bool ok = true;
    off_t sent = 0;
    while (ok && in.good()) {
        in.read(buf, sizeof(buf));
        std::streamsize count = in.gcount();
        const char* ptr = buf;
        while (count > 0) {
            ssize_t written = libssh2_sftp_write(fh, ptr, static_cast<size_t>(count));
            if (written <= 0) { ok = false; break; }
            ptr += written;
            count -= written;
            sent += written;
        }
    }
    if (libssh2_sftp_close(fh) != 0 || in.bad() || sent != local.st_size) ok = false;
    int rc = -1;
    if (ok) {
        rc = exists ? libssh2_sftp_posix_rename(sftp.get(), temp.c_str(), remotePath.c_str())
                    : libssh2_sftp_rename_ex(sftp.get(), temp.c_str(), temp.size(), remotePath.c_str(), remotePath.size(), 0);
    }
    if (rc != 0) {
        libssh2_sftp_unlink(sftp.get(), temp.c_str());
        return throwJsError(env, ok ? "无法提交远端文件，请确认服务器支持原子替换" : "SFTP 上传中断");
    }
    napi_value undef; napi_get_undefined(env, &undef); return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库以执行 SFTP 上传");
#endif
}

napi_value SftpDownload(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 3;
    napi_value args[3];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    auto h = findSession(getStringArg(env, args[0]));
    if (!h) return throwJsError(env, "SSH 会话已关闭");
    std::string remotePath = getStringArg(env, args[1]);
    std::string localPath = getStringArg(env, args[2]);

    std::lock_guard<std::mutex> lk(h->mtx);
    auto sftp = std::unique_ptr<LIBSSH2_SFTP, decltype(&libssh2_sftp_shutdown)>(
        libssh2_sftp_init(h->session), libssh2_sftp_shutdown);
    if (!sftp) return throwJsError(env, "SFTP 初始化失败");
    LIBSSH2_SFTP_ATTRIBUTES attrs{};
    if (libssh2_sftp_lstat(sftp.get(), remotePath.c_str(), &attrs) != 0 ||
        !LIBSSH2_SFTP_S_ISREG(attrs.permissions) || !(attrs.flags & LIBSSH2_SFTP_ATTR_SIZE)) {
        return throwJsError(env, "只能下载可读取的普通文件");
    }
    auto* fh = libssh2_sftp_open(sftp.get(), remotePath.c_str(), LIBSSH2_FXF_READ, 0);
    if (!fh) return throwJsError(env, "无法打开远端文件");
    int fd = ::open(localPath.c_str(), O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
    if (fd < 0) {
        libssh2_sftp_close(fh);
        return throwJsError(env, "无法创建本地临时下载文件");
    }
    char buf[65536];
    ssize_t n;
    uint64_t received = 0;
    while ((n = libssh2_sftp_read(fh, buf, sizeof(buf))) > 0) {
        ssize_t pos = 0;
        while (pos < n) {
            ssize_t written = ::write(fd, buf + pos, n - pos);
            if (written <= 0) break;
            pos += written;
        }
        if (pos != n) break;
        received += n;
    }
    int closeFile = ::close(fd);
    int closeRemote = libssh2_sftp_close(fh);
    if (n != 0 || received != attrs.filesize || closeFile != 0 || closeRemote != 0) {
        ::unlink(localPath.c_str());
        return throwJsError(env, "SFTP 下载中断或文件不完整");
    }
    napi_value undef; napi_get_undefined(env, &undef); return undef;
#else
    (void)info;
    return throwJsError(env, "请先接入 HarmonyOS libssh2 静态库以执行 SFTP 下载");
#endif
}

napi_value Close(napi_env env, napi_callback_info info) {
#ifdef WYL_HAS_LIBSSH2
    size_t argc = 1;
    napi_value args[1];
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
    std::string sid = getStringArg(env, args[0]);
    std::shared_ptr<SshHandle> h;
    {
        std::lock_guard<std::mutex> lk(gSessionsMtx);
        auto it = gSessions.find(sid);
        if (it != gSessions.end()) { h = it->second; gSessions.erase(it); }
    }
    if (h) {
        h->closed.store(true);
        if (h->readerThread.joinable()) h->readerThread.join();
        std::lock_guard<std::mutex> lk(h->mtx);
        if (h->onDataTsfn) { napi_release_threadsafe_function(h->onDataTsfn, napi_tsfn_abort); h->onDataTsfn = nullptr; }
        if (h->onExitTsfn) { napi_release_threadsafe_function(h->onExitTsfn, napi_tsfn_abort); h->onExitTsfn = nullptr; }
        if (h->shell) { libssh2_channel_free(h->shell); h->shell = nullptr; }
        if (h->session) { libssh2_session_disconnect(h->session, "bye"); libssh2_session_free(h->session); h->session = nullptr; }
        if (h->sock >= 0) { ::close(h->sock); h->sock = -1; }
    }
#else
    (void)info;
#endif
    napi_value undef;
    napi_get_undefined(env, &undef);
    return undef;
}

napi_value Init(napi_env env, napi_value exports) {
#ifdef WYL_HAS_LIBSSH2
    libssh2_init(0);
#endif
    napi_property_descriptor desc[] = {
        {"isLibssh2Ready", nullptr, IsLibssh2Ready, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"version", nullptr, Version, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"probeHostKey", nullptr, ProbeHostKey, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"connect", nullptr, Connect, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"startShell", nullptr, StartShell, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"write", nullptr, Write, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"resize", nullptr, Resize, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"exec", nullptr, Exec, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"checkZip", nullptr, CheckZip, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpList", nullptr, SftpList, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpMkdir", nullptr, SftpMkdir, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpRename", nullptr, SftpRename, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpRemove", nullptr, SftpRemove, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpUpload", nullptr, SftpUpload, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"sftpDownload", nullptr, SftpDownload, nullptr, nullptr, nullptr, napi_default, nullptr},
        {"close", nullptr, Close, nullptr, nullptr, nullptr, napi_default, nullptr},
    };
    napi_define_properties(env, exports, sizeof(desc) / sizeof(desc[0]), desc);
    return exports;
}

} // namespace

static napi_module wylSshModule = {
    .nm_version = 1,
    .nm_flags = 0,
    .nm_filename = nullptr,
    .nm_register_func = Init,
    .nm_modname = "wyl_ssh",
    .nm_priv = nullptr,
    .reserved = {0},
};

extern "C" __attribute__((constructor)) void RegisterWylSshModule(void) {
    napi_module_register(&wylSshModule);
}
