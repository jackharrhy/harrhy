cmake_minimum_required(VERSION 3.22)
project(computer_geometry LANGUAGES CXX)
include(FetchContent)
if(POLICY CMP0135)
  cmake_policy(SET CMP0135 NEW)
endif()

# Pull only pinned upstream sources. Do not execute their build scripts.
file(READ "${CMAKE_CURRENT_SOURCE_DIR}/sources.json" sources)
foreach(dep IN ITEMS manifold clipper)
  string(JSON url GET "${sources}" ${dep} url)
  string(JSON sha GET "${sources}" ${dep} sha256)
  if(DEFINED ENV{COMPUTER_GEOMETRY_ARCHIVES})
    set(url "$ENV{COMPUTER_GEOMETRY_ARCHIVES}/${dep}.tar.gz")
  endif()
  FetchContent_Declare(${dep} URL "${url}" URL_HASH SHA256=${sha}
    SOURCE_SUBDIR computer-unused)
endforeach()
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
