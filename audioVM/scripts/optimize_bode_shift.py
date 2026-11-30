#!/usr/bin/env python3
"""Fit all-pass cascades for BodeShift quadrature generation.

The two cascades have unity magnitude, so the optimization only needs to fit
their relative phase to +90 degrees.  Frequencies are logarithmically spaced
and low frequencies receive a strongly larger weight: by default, 20 Hz has
roughly 2,400 times the weight of 10 kHz.

Requires NumPy and SciPy:
    python3 -m pip install numpy scipy

Example:
    python3 scripts/optimize_bode_shift.py --sections 6 --sample-rate 44100
"""

from __future__ import annotations

import argparse
import math

import numpy as np
from scipy.optimize import differential_evolution, least_squares


def allpass_phase(coefficients: np.ndarray, omega: np.ndarray) -> np.ndarray:
    """Phase of product((a + z^-1) / (1 + a z^-1)) at z = exp(j*omega)."""
    z_inverse = np.exp(-1j * omega)
    response = np.ones_like(z_inverse)
    for coefficient in coefficients:
        response *= (coefficient + z_inverse) / (1.0 + coefficient * z_inverse)
    return np.angle(response)


def wrapped_angle(angle: np.ndarray) -> np.ndarray:
    return np.angle(np.exp(1j * angle))


def cpp_array(name: str, values: np.ndarray) -> str:
    formatted = ", ".join(f"{value:.9f}f" for value in values)
    return f"static constexpr std::array<float, {len(values)}> {name} = {{{formatted}}};"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sample-rate", type=float, default=44100.0)
    parser.add_argument("--sections", type=int, default=6,
                        help="number of all-pass sections in each cascade")
    parser.add_argument("--min-frequency", type=float, default=20.0)
    parser.add_argument("--max-frequency", type=float, default=16000.0)
    parser.add_argument("--points", type=int, default=1024)
    parser.add_argument("--low-weight-power", type=float, default=1.25,
                        help="weight is (min_frequency / frequency) ** power")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--de-iterations", type=int, default=800)
    args = parser.parse_args()

    if args.sections < 1:
        parser.error("--sections must be positive")
    if not 0 < args.min_frequency < args.max_frequency < args.sample_rate / 2:
        parser.error("frequencies must satisfy 0 < min < max < Nyquist")
    if args.points < 8:
        parser.error("--points must be at least 8")

    frequencies = np.geomspace(args.min_frequency, args.max_frequency, args.points)
    omega = 2.0 * math.pi * frequencies / args.sample_rate
    # Normalize to keep the residual scale independent of the number of bins.
    weights = (args.min_frequency / frequencies) ** args.low_weight_power
    weights /= weights.sum()
    residual_scale = np.sqrt(weights)
    target_phase = math.pi / 2.0

    def phase_error(parameters: np.ndarray) -> np.ndarray:
        left = parameters[:args.sections]
        right = parameters[args.sections:]
        relative_phase = allpass_phase(left, omega) - allpass_phase(right, omega)
        return wrapped_angle(relative_phase - target_phase)

    def residual(parameters: np.ndarray) -> np.ndarray:
        return residual_scale * phase_error(parameters)

    def cost(parameters: np.ndarray) -> float:
        return float(np.sum(residual(parameters) ** 2))

    # |a| < 1 is the stability region for this first-order all-pass form.
    # Differential evolution avoids committing the later local solve to one
    # arbitrary ordering/local minimum; least_squares then provides precision.
    bounds = [(-0.999, 0.999)] * (2 * args.sections)
    global_result = differential_evolution(
        cost,
        bounds,
        seed=args.seed,
        workers=1,
        updating="immediate",
        polish=False,
        maxiter=args.de_iterations,
        popsize=20,
        tol=1e-9,
    )
    local_result = least_squares(
        residual,
        global_result.x,
        bounds=(np.full(2 * args.sections, -0.999),
                np.full(2 * args.sections, 0.999)),
        xtol=1e-13,
        ftol=1e-13,
        gtol=1e-13,
        max_nfev=100000,
    )

    coefficients = local_result.x
    error = phase_error(coefficients)
    # With equal-magnitude quadrature branches, an error e leaves an image
    # amplitude ratio of |tan(e / 2)| relative to the desired sideband.
    image_ratio = np.abs(np.tan(error / 2.0))
    rejection_db = -20.0 * np.log10(np.maximum(image_ratio, 1e-20))

    print(f"weighted RMS phase error: {np.sqrt(cost(coefficients)) * 180 / math.pi:.4f} degrees")
    print(f"worst phase error:        {np.max(np.abs(error)) * 180 / math.pi:.4f} degrees")
    print(f"weighted image rejection: {np.sum(weights * rejection_db):.2f} dB")
    print()
    print(cpp_array("kInPhaseCoefs", coefficients[:args.sections]))
    print(cpp_array("kQuadratureCoefs", coefficients[args.sections:]))
    print()
    print("frequency (Hz)  phase error (deg)  image rejection (dB)")
    for frequency in (20, 40, 80, 160, 320, 640, 1280, 2560, 5120, 10240, 16000):
        if args.min_frequency <= frequency <= args.max_frequency:
            index = int(np.argmin(np.abs(frequencies - frequency)))
            print(f"{frequencies[index]:14.2f}  {error[index] * 180 / math.pi:17.3f}"
                  f"  {rejection_db[index]:20.2f}")


if __name__ == "__main__":
    main()
