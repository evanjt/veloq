cmake_minimum_required(VERSION 3.9.0)
project(Veloqrs)

set (CMAKE_VERBOSE_MAKEFILE ON)
set (CMAKE_CXX_STANDARD 17)

# Resolve the path to the uniffi-bindgen-react-native package
execute_process(
    COMMAND node -p "require.resolve('uniffi-bindgen-react-native/package.json')"
    OUTPUT_VARIABLE UNIFFI_BINDGEN_PATH
    OUTPUT_STRIP_TRAILING_WHITESPACE
)
# Get the directory; get_filename_component and cmake_path will normalize
# paths with Windows path separators.
get_filename_component(UNIFFI_BINDGEN_PATH "${UNIFFI_BINDGEN_PATH}" DIRECTORY)

# Specifies a path to native header files.
include_directories(
    ../cpp
    ../cpp/generated

    ${UNIFFI_BINDGEN_PATH}/cpp/includes
)

add_library(veloqrs_jni            SHARED
    ../cpp/veloqrs.cpp
    ../cpp/generated/veloqrs.cpp
    cpp-adapter.cpp
)

# 16 KB page alignment for Android 15+
target_link_options(veloqrs_jni PRIVATE "-Wl,-z,max-page-size=16384")

# Set C++ compiler flags
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -O2")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -fexceptions")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -frtti")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -fstack-protector-all")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -Wall")
set(CMAKE_CXX_FLAGS "${CMAKE_CXX_FLAGS} -Werror")

# Add ReactAndroid libraries, being careful to account for different versions.
find_package(ReactAndroid REQUIRED CONFIG)
find_library(LOGCAT log)

target_link_libraries(veloqrs_jni ReactAndroid::reactnative)

find_package(fbjni REQUIRED CONFIG)
target_link_libraries(
  veloqrs_jni
  fbjni::fbjni
  ReactAndroid::jsi
  ${LOGCAT}
)
# Link against libveloqrs.so from the Rust build's output for this selection,
# which Gradle passes in and also packages as jniLibs. IMPORTED SHARED tells
# CMake about the library without copying it.
if(NOT DEFINED VELOQRS_RUST_LIB_DIR)
  message(FATAL_ERROR "VELOQRS_RUST_LIB_DIR is unset: build through Gradle, which runs the Rust build first")
endif()
add_library(veloqrs SHARED IMPORTED)
set_target_properties(veloqrs PROPERTIES
  IMPORTED_LOCATION ${VELOQRS_RUST_LIB_DIR}/${ANDROID_ABI}/libveloqrs.so
  IMPORTED_NO_SONAME TRUE
)
target_link_libraries(veloqrs_jni veloqrs)
