#!/bin/bash
# machine.sh: what this runner is
model=$(lscpu | sed -n 's/^Model name: *//p')
memory=$(free -m | awk '/^Mem/{print $2}')
echo "TRIAL machine cpus=$(nproc) memory=$memory model=$model"
