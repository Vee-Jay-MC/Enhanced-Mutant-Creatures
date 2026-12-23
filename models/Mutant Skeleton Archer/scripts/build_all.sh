#!/bin/sh
# Regenerate every clip in order (each step appends to the last), then validate.
cd "$(dirname "$0")" && python animate.py && python storm.py save && python harpoon.py save && python moving.py save && python deadeye.py save && python scatter.py save && python validate_clips.py
