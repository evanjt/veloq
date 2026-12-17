# Measures an empty Qt Quick window, for its size and memory. Not part of the build.
QT += quick network
CONFIG += release c++17
SOURCES += main.cpp
TARGET = qt-probe
