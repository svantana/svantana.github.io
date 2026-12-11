#!/usr/bin/env bash
set -euo pipefail

generate=0
case "${1:-}" in
  '') ;;
  -gen) generate=1 ;;
  *)
    echo "usage: ${0##*/} [-gen]" >&2
    exit 2
    ;;
esac

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
temp_dir="$(mktemp -d "${TMPDIR:-/tmp}/audiovm-presets.XXXXXX")"
trap 'rm -rf "$temp_dir"' EXIT
cd "$project_dir"

# Keep the seed and selected sample rate so a failing fuzz case can be repeated.
read -r random_seed sample_rate < <(python3 -c 'import random, secrets; seed = secrets.randbits(32); print(seed, random.Random(seed).randint(30000, 60000))')
printf 'Random seed: %s\n' "$random_seed"
printf 'Sample rate: %s Hz\n' "$sample_rate"

"${CXX:-c++}" \
  -std=c++17 -O3 -ffast-math \
  "$project_dir/cpp/AudioVM.cpp" \
  "$project_dir/tests/TestPresets.cpp" \
  -o "$temp_dir/test-presets"

if ((generate)); then
  # This helper emits source only; generated benchmark binaries remain -O3.
  "${CXX:-c++}" \
    -std=c++17 \
    "$project_dir/cpp/AudioVM.cpp" \
    "$project_dir/tests/GeneratePresetCode.cpp" \
    -o "$temp_dir/generate-preset-code"
fi

"${CXX:-c++}" \
  -std=c++17 -O3 -ffast-math \
  "$project_dir/cpp/AudioVM.cpp" \
  "$project_dir/tests/test_runtime_when.cpp" \
  -o "$temp_dir/test-runtime-when"

"${CXX:-c++}" \
  -std=c++17 -O3 -ffast-math \
  "$project_dir/cpp/AudioVM.cpp" \
  "$project_dir/tests/test_op_definitions.cpp" \
  -o "$temp_dir/test-op-definitions"

if ((generate)); then
  "${CXX:-c++}" \
    -std=c++17 -O3 -ffast-math \
    "$project_dir/cpp/AudioVM.cpp" \
    "$project_dir/tests/test_codegen.cpp" \
    -o "$temp_dir/test-codegen"
fi

"${CXX:-c++}" \
  -std=c++17 -O3 -ffast-math \
  "$project_dir/tests/test_filter_gain.cpp" \
  -o "$temp_dir/test-filter-gain"

"$temp_dir/test-runtime-when"
"$temp_dir/test-op-definitions"
if ((generate)); then
  "$temp_dir/test-codegen"
fi
"$temp_dir/test-filter-gain"

presets=()
while IFS= read -r -d '' preset; do
  presets+=("$preset")
done < <(find web/presets -maxdepth 1 -type f -name '*.py' -print0 | sort -z)

if ((${#presets[@]} == 0)); then
  echo "No preset files found in web/presets" >&2
  exit 1
fi

ops_total=0
controls_total=0
peak_total=0
rt_total=0
idle_total=0
rt_gen_total=0
rt_gen_count=0
header_name=name
header_ops='processed ops'
header_controls=controls
header_peak=peak
header_rt='RT (ppm)'
header_idle=idle
header_rt_gen='RT-gen'
name_width=${#header_name}
ops_width=${#header_ops}
controls_width=${#header_controls}
peak_width=${#header_peak}
rt_width=${#header_rt}
idle_width=${#header_idle}
rt_gen_width=${#header_rt_gen}
average_name=average
((${#average_name} > name_width)) && name_width=${#average_name}
for preset in "${presets[@]}"; do
  preset_name="${preset#web/presets/}"
  ((${#preset_name} > name_width)) && name_width=${#preset_name}
done

if ((generate)); then
  printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s  %${rt_gen_width}s\n" \
    "$header_name" "$header_ops" "$header_controls" "$header_peak" "$header_rt" "$header_idle" "$header_rt_gen"
else
  printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s\n" \
    "$header_name" "$header_ops" "$header_controls" "$header_peak" "$header_rt" "$header_idle"
fi
for preset in "${presets[@]}"; do
  preset_name="${preset#web/presets/}"
  program_json="$temp_dir/program.json"
  PYTHONDONTWRITEBYTECODE=1 PYTHONPATH="$project_dir/python" \
    python3 tests/compile_preset.py "$preset" > "$program_json"
  result="$("$temp_dir/test-presets" "$preset" "$random_seed" "$sample_rate" < "$program_json")"
  IFS=$'\t' read -r ops controls peak realtime_factor idle_factor <<< "$result"
  printf -v peak '%.4f' "$peak"
  printf -v realtime_factor '%.0f' "$realtime_factor"
  printf -v idle_factor '%.0f' "$idle_factor"
  if ((generate)); then
    realtime_factor_gen=FAIL
    generated_header="$temp_dir/GeneratedPreset.h"
    generated_test="$temp_dir/test-generated-preset"
    if "$temp_dir/generate-preset-code" < "$program_json" > "$generated_header" 2>/dev/null && \
        "${CXX:-c++}" -std=c++17 -O3 -ffast-math -I"$project_dir/cpp" -I"$temp_dir" \
          "$project_dir/cpp/AudioVM.cpp" "$project_dir/tests/TestGeneratedPreset.cpp" -o "$generated_test" 2>/dev/null; then
      if generated_result="$("$generated_test" "$preset" "$random_seed" "$sample_rate" "$program_json" 2>/dev/null)"; then
        printf -v realtime_factor_gen '%.0f' "$generated_result"
        rt_gen_total="$(awk -v total="$rt_gen_total" -v value="$realtime_factor_gen" 'BEGIN { print total + value }')"
        rt_gen_count=$((rt_gen_count + 1))
      fi
    fi
  fi
  if ((generate)); then
    printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s  %${rt_gen_width}s\n" \
      "$preset_name" "$ops" "$controls" "$peak" "$realtime_factor" "$idle_factor" "$realtime_factor_gen"
  else
    printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s\n" \
      "$preset_name" "$ops" "$controls" "$peak" "$realtime_factor" "$idle_factor"
  fi
  ops_total=$((ops_total + ops))
  controls_total=$((controls_total + controls))
  peak_total="$(awk -v total="$peak_total" -v value="$peak" 'BEGIN { print total + value }')"
  rt_total="$(awk -v total="$rt_total" -v value="$realtime_factor" 'BEGIN { print total + value }')"
  idle_total="$(awk -v total="$idle_total" -v value="$idle_factor" 'BEGIN { print total + value }')"
done

average_ops="$(awk -v total="$ops_total" -v count="${#presets[@]}" 'BEGIN { printf "%.1f", total / count }')"
average_controls="$(awk -v total="$controls_total" -v count="${#presets[@]}" 'BEGIN { printf "%.1f", total / count }')"
average_peak="$(awk -v total="$peak_total" -v count="${#presets[@]}" 'BEGIN { printf "%.4f", total / count }')"
average_rt="$(awk -v total="$rt_total" -v count="${#presets[@]}" 'BEGIN { printf "%.0f", total / count }')"
average_idle="$(awk -v total="$idle_total" -v count="${#presets[@]}" 'BEGIN { printf "%.0f", total / count }')"
if ((generate)); then
  average_rt_gen=FAIL
  if ((rt_gen_count > 0)); then
    average_rt_gen="$(awk -v total="$rt_gen_total" -v count="$rt_gen_count" 'BEGIN { printf "%.0f", total / count }')"
  fi
  printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s  %${rt_gen_width}s\n" \
    "$average_name" "$average_ops" "$average_controls" "$average_peak" "$average_rt" "$average_idle" "$average_rt_gen"
else
  printf "%-${name_width}s  %${ops_width}s  %${controls_width}s  %${peak_width}s  %${rt_width}s  %${idle_width}s\n" \
    "$average_name" "$average_ops" "$average_controls" "$average_peak" "$average_rt" "$average_idle"
fi
