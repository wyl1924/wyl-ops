cmake_minimum_required(VERSION 3.16)
project(wyl_ssh)

set(CMAKE_CXX_STANDARD 17)
set(NATIVERENDER_ROOT_PATH ${CMAKE_CURRENT_SOURCE_DIR})

add_library(wyl_ssh SHARED ssh_napi.cpp)
target_link_libraries(wyl_ssh PUBLIC libace_napi.z.so libhilog_ndk.z.so)

# Automatically link prebuilt HarmonyOS libssh2 + OpenSSL when placed in third_party/libssh2/${OHOS_ARCH}/
set(LIBSSH2_DIR "${CMAKE_CURRENT_SOURCE_DIR}/third_party/libssh2/${OHOS_ARCH}")
if(EXISTS "${LIBSSH2_DIR}/include/libssh2.h" AND EXISTS "${LIBSSH2_DIR}/lib/libssh2.a")
    target_compile_definitions(wyl_ssh PRIVATE WYL_HAS_LIBSSH2=1)
    target_include_directories(wyl_ssh PRIVATE "${LIBSSH2_DIR}/include")
    target_link_libraries(wyl_ssh PRIVATE
        "${LIBSSH2_DIR}/lib/libssh2.a"
        "${LIBSSH2_DIR}/lib/libssl.a"
        "${LIBSSH2_DIR}/lib/libcrypto.a"
    )
    message(STATUS "WYL Ops NAPI: libssh2 enabled from ${LIBSSH2_DIR}")
else()
    message(STATUS "WYL Ops NAPI: libssh2 static libs not found in ${LIBSSH2_DIR}; building bridge stub cleanly")
endif()
