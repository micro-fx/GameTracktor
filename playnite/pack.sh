#!/bin/sh
# Builds the add-on into public/gametracktor.pext, a zip that Playnite opens. Needs the .NET SDK 8 or newer.
set -e
cd "$(dirname "$0")"
dotnet build -c Release -o out --nologo -v quiet
rm -f ../public/gametracktor.pext
(cd out && zip -qX ../../public/gametracktor.pext extension.yaml icon.png GameTracktor.dll)
rm -rf out obj bin
