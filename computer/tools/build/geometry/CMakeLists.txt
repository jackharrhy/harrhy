cmake_minimum_required(VERSION 3.22)
project(computer_geometry LANGUAGES CXX)
include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

# Pull only pinned upstream sources. Do not execute their build scripts.
FetchContent_Declare(manifold
  URL https://codeload.github.com/elalish/manifold/tar.gz/ce50d78021d64507f89e8c9fc2c2e51018117857
  URL_HASH SHA256=c7b3626593380866b599f7b5927de857d4780e94fdb97bf2f015a879d7084537
  SOURCE_SUBDIR computer-unused)
FetchContent_Declare(clipper
  URL https://codeload.github.com/AngusJohnson/Clipper2/tar.gz/46f639177fe418f9689e8ddb74f08a870c71f5b4
  URL_HASH SHA256=73f5783e0c88299976334f48e3e356c756b96212c652ecc8bceec3bd99455bcb
  SOURCE_SUBDIR computer-unused)
FetchContent_MakeAvailable(manifold clipper)
set(m ${manifold_SOURCE_DIR})
set(c ${clipper_SOURCE_DIR}/CPP/Clipper2Lib)
file(GLOB kernel "${m}/src/*.cpp" "${m}/bindings/c/*.cpp")
add_library(computer_geometry STATIC ${kernel}
  ${m}/src/cross_section/cross_section.cpp
  ${c}/src/clipper.engine.cpp ${c}/src/clipper.offset.cpp
  ${c}/src/clipper.rectclip.cpp ${c}/src/clipper.triangulation.cpp)
target_include_directories(computer_geometry PRIVATE
  ${m}/include ${m}/bindings/c/include ${m}/bindings/c ${c}/include)
target_compile_features(computer_geometry PRIVATE cxx_std_17)
target_compile_definitions(computer_geometry PRIVATE MANIFOLD_PAR=-1 MANIFOLD_CROSS_SECTION)
set_target_properties(computer_geometry PROPERTIES
  POSITION_INDEPENDENT_CODE ON ARCHIVE_OUTPUT_DIRECTORY_RELEASE "${CMAKE_BINARY_DIR}")
if(MSVC)
  target_compile_options(computer_geometry PRIVATE /DNOMINMAX /bigobj /fp:precise)
else()
  target_compile_options(computer_geometry PRIVATE -fno-exceptions -ffp-contract=off -ffunction-sections -fdata-sections)
endif()
