export const DEFAULT_CONFIGS = [
  {
    name: "Acid Bass",
    config: {
      audio: { patch: "patches/acid-bass.json" },
      body: { width: 4, height: 2.2, depth: 0.5, corner: 0.18, bevel: 0.3, material: { color: "#999", roughness: 0.45, metalness: 0.45 } },
      knobs: [
        { label: "CUTOFF", x: -1.25, y: 0.4, radius: 0.22, height: 0.18, value: 0.5, audio: { control: "cutoff" }, material: { color: "#aaa" }, labelColor: "#000" },
        { label: "RESONANCE", x: -0.42, value: 0.3, audio: { control: "resonance" } },
        { label: "COLOR", x: 0.42, value: 0.5, audio: { control: "color" } },
        { label: "DRIVE", x: 1.25, value: 0.1, audio: { control: "drive" } }
      ],
      buttons: [
        { label: "C", x: -1.2, y: -0.55, width: 0.55, length: 0.4, height: 0.1, interaction: "momentary", audio: { note: 48 }, material: { color: "#aaa" }, labelColor: "#222" },
        { label: "D", x: -0.4, interaction: "momentary", audio: { note: 50 } },
        { label: "E", x: 0.4, interaction: "momentary", audio: { note: 52 } },
        { label: "G", x: 1.2, interaction: "momentary", audio: { note: 55 } }
      ],
      labels: [{ text: "silverbox", x: -1.2, y: 0.85, fontsize: 24, material: { color: "#000" } }],
      surface: {
        z: -0.05,
        material: { color: "rgb(255, 179, 245)" },
        texture: { pattern: "grid", size: 1, width: 0.02, color: "#fff" }
      },
      skybox: {
        color: "#768", intensity: 3.0, radius: 40,
        circles: { color: "#fff", count: 14, size: 26, spread: 3, seed: 1337 },
      },
      spotlight: [{x: 0, y: -2, z: 3, color: "#fff", intensity: 1, shadowRadius: 5}],
      render: {
        material: "standard", pixelRatio: 2.0, shadows: true, shadowMapSize: 2048,
        softboxShadowCount: 2, detailShadows: true,
        continuous: false, showFps: true,
      },
      physics: { dropHeight: 0, tilt: { x: 0, y: 0, z: 0 } }
    }
  },
  {
    name: "BarbieSynth",
    config: {
      constants: { "bodyColor": "#b6a" },
      body: {
        width: 4.2, height: 3, depth: 0.5,
        corner: 0.2, bevel: 0.5, cornerSegments: 10, bevelSegments: 10,
        material: { color: "bodyColor", roughness: 0.4, metalness: 0.4, opacity:1.0 }
      },
      knobs: [
        { label: "BOUNCE", x: -1.6, y: 0.8, radius: 0.15, height: 0.2,
            material: { color: "#e9a", roughness: 0.4, metalness: 0.3 }, value: 0.62, topRounding: 0.2,
            markColor: "#645", markLength: 0.7, markWidth: 0.25,
            labelColor: "#fff", labelSize: 0.15
        },
        { label: "SHAKE",   x: -0.8, value: 0.28 },
        { label: "HAPPY", value: 0.1 },
        { label: "SAD",  value: 0.55 },
        { label: "BIG",  y:0.97, value: 0.5, radius: 0.3,
          "topRounding": 0.3,
          "skirtFactor": 0.5,
          "skirtRounding": 0.98,
          "markLength": 0.36,
          "markWidth": 0.14,
          material: { roughness: 0.4, metalness: 0.1 }
         }
      ],
      buttons: [
        { label: "PLAY",  labelColor: "#b39", labelSize: 0.15, x: -1.2, y: -0.95, width: 0.34, length: 0.28, height: 0.1, material: { color: "#ecd", roughness: 0.4, metalness: 0.25 } },
        { label: "STOP",  x: -0.4 },
        { label: "REC" },
        { label: "FUN!" }
      ],
      sliders: [
        { label: "EXCITE", labelColor: "#fff", labelSize: 0.15, x: -1.7, y: -0.05, length: 0.7, orientation: 0, value: 0.75, material: { color: "#e9a" }, capWidth: 0.14, capLength: 0.2, capHeight: 0.12, capRoundedness: 0.8 },
        { label: "ENHANCE", x: -1.2, value: 0.35 },
        { label: "ENGAGE", x: 1.2, value: 0.6 },
        { label: "ENTRANCE",  x: 1.7, value: 0.9 }
      ],
      labels: [
        {
          text: "BarbieSynth", font: "Brush Script MT", fontsize: 55, fontweight: "500", align: "left",
          x: -2.1, y: 1.25,
          material: { color: "#ffc", roughness: 0.4, metalness: 0.35 }
        }
      ],
      lcd: {
        x: 0, y: -0.05, width: 1.6, height: 0.8, bezel: 0.05,
        bezelColor: "#434", roundedness: 0.1,
        text: "you are\nbeautiful", textColor: "#fab",
        backgroundColor: "#048", material: { roughness: 0.1, metalness: 0.0 }
      },
      surface: {
        z: -0.05,
        material: { color: "#3cb" },
        texture: { pattern: "grid", size: 1, width: 0.02, color: "#fff" }
      },
      skybox: {
        color: "#642", intensity: 3.0, radius: 40,
        circles: { color: "#fff", count: 14, size: 26, spread: 3, seed: 1337 },
      },
      spotlight: [{x: 0, y: -2, z: 3, color: "#fff", intensity: 1, shadowRadius: 5}],
      render: {
        material: "standard", pixelRatio: 2.0, shadows: true, shadowMapSize: 2048,
        softboxShadowCount: 2, detailShadows: true,
        continuous: false, showFps: true,
      },
      physics: {
        dropHeight: 0.0,
        tilt: { x: 0.0, y: 0.0, z: 0.0 },
        restitution: 0.28,
        friction: 0.15,
        gravity: { x: 0, y: -9.82, z: 0 }
      }
    }
  },
  {
    name: "Candy",
    config: {
      constants: { "bodyColor": "#fe5" },
      body: {
        width: 4.0, height: 2, depth: 0.8, corner: 0.4, bevel: 0.7, cornerSegments: 16, bevelSegments: 16,
        material: { color: "bodyColor", roughness: 0.15, metalness: 0.0, flatShading: false }
      },
      knobs: [
        { label: "Sugar", x: -1.4, y: 0, radius: 0.3, height: 0.25, segments: 32, flatShading: false,
            material: { color: "#fe5", roughness: 0.15, metalness: 0 }, value: 0.62, topRounding: 0.7,
            markColor: "#f5c", markLength: 0.5, markWidth: 0.2,
            labelColor: "#f5c", labelSize: 0.2
        },
        { label: "Acid",   x: -0.5, value: 0.28 },
        { label: "Fat", value: 0.1 },
        { label: "Heat", value: 0.5 }
      ],
      labels: [
        {
          text: "Candy", font: "Brush Script MT", fontsize: 70, fontweight: "500", align: "left",
          x: -1.95, y: 0.7,
          material: { color: "#f5c", roughness: 0.4, metalness: 0 }
        }
      ],
      surface: { z: -0.01, material: { color: "#f8d", roughness: 0.4 }},
      skybox: { color: "#a65", intensity: 1.0, 
        circles: { color: "#fff", count: 14, size: 40, spread: 3, seed: 1337 },
      },
      spotlight: [{ x: 0, y: -2, z: 3, color: "#fcf", intensity: 1, shadowRadius: 4}],
      render: {
        material: "standard",
        pixelRatio: 2.0,
        shadows: true,
        shadowMapSize: 2048,
        softboxShadowCount: 2,
        detailShadows: true,
        continuous: false,
        showFps: true,
      },
      physics: {
        dropHeight: 0.0,
        tilt: { x: 0.0, y: 0.0, z: 0.0 },
        restitution: 0.28,
        friction: 0.15,
        gravity: { x: 0, y: -9.82, z: 0 }
      }
    }
  },
  {
    name: "Darkwave",
    config: {
      constants: { "bodyColor": "#111" },
      body: {
        width: 4.0, height: 2, depth: 0.6, corner: 0.25, bevel: 0.75, cornerSegments: 1, bevelSegments: 1,
        material: { color: "bodyColor", roughness: 0.5, metalness: 0.3, opacity:1.0, flatShading: true }
      },
      knobs: [
        { label: "BLACK", x: -1.4, y: -0.1, radius: 0.25, height: 0.2, segments: 6, smoothShading: false,
            material: { color: "#ff0", roughness: 0.4, metalness: 0.3, flatShading: true}, value: 0.62, topRounding: 0.2,
            markColor: "#000", markLength: 0.64, markWidth: 0.3,
            labelColor: "#ff0", labelSize: 0.18
        },
        { label: "PAIN",   x: -0.5, value: 0.28 },
        { label: "HARD", value: 0.1 },
        { label: "SICK", value: 0.5 }
      ],
      labels: [
        {
          text: "DARKWAVE", font: "Times New Roman", fontsize: 40, fontweight: "500", align: "left",
          x: -1.8, y: 0.6,
          material: { color: "#ff0", roughness: 0.4, metalness: 0.35 }
        }
      ],
      surface: { z: -0.001, material: { color: "#500" }},
      skybox: { color: "#a5a", intensity: 1.0, radius: 40},
      spotlight: [{x: 0, y: -2, z: 3, color: "#f0f", intensity: 2.5, shadowRadius: 4}],
      render: {
        material: "standard",
        pixelRatio: 2.0,
        shadows: true,
        shadowMapSize: 2048,
        softboxShadowCount: 2,
        detailShadows: true,
        continuous: false,
        showFps: true,
      },
      physics: {
        dropHeight: 0.0,
        tilt: { x: 0.0, y: 0.0, z: 0.0 },
        restitution: 0.28,
        friction: 0.15,
        gravity: { x: 0, y: -9.82, z: 0 }
      }
    }
  },
  {
    name: "Ice Box",
    config: {
  "body": {
    "width": 4.4, "height": 2.65, "depth": 0.72, "corner": 0.5, "bevel": 1,
    "cornerSegments": 24, "bevelSegments": 16,
    "material": {
      "color": "#d9f7ff",
      "roughness": 0.07,
      "metalness": 0,
      "transmission": 1,
      "ior": 1.3,
      "thickness": 0.48,
      "attenuationColor": "#a9eaff",
      "attenuationDistance": 1.5,
      "dispersion": 10
    }
  },
  "sliders": [
    {
      "label": "MELT",
      "labelColor": "#eaffff",
      "labelSize": 0.15,
      "x": -1.45,
      "y": -0.15,
      "length": 1.05,
      "orientation": 0,
      "value": 0.3,
      "capWidth": 0.18,
      "capLength": 0.25,
      "capHeight": 0.13,
      "capRoundedness": 0.9,
      "material": {
        "color": "#f0feff",
        "roughness": 0.12,
        "metalness": 0.05,
        "transmission": 0.55,
        "ior": 1.31,
        "thickness": 0.15
      }
    },
    {
      "label": "PRISM",
      "x": -0.48,
      "value": 0.68
    },
    {
      "label": "FROST",
      "x": 0.48,
      "value": 0.47
    },
    {
      "label": "DRIFT",
      "x": 1.45,
      "value": 0.82
    }
  ],
  "labels": [
    {
      "text": "ICE BOX",
      "x": -1.85,
      "y": 0.86,
      "fontsize": 32,
      "font": "Arial",
      "fontweight": "700",
      "align": "left",
      "material": {
        "color": "#ffffff",
        "roughness": 0.25,
        "metalness": 0.1
      }
    }
  ],
  "surface": {
    "z": -0.5,
    "material": {
      "color": "#356b8a",
      "roughness": 0.42,
      "metalness": 0.08
    },
    "texture": {
      "pattern": "grid",
      "size": 0.5,
      "width": 0.025,
      "color": "#eee",
      "background": "#111"
    }
  },
  "skybox": {
    "color": "#10233b",
    "intensity": 3.5,
    "radius": 40,
    "circles": {
      "color": "#d6fbff",
      "count": 18,
      "size": 34,
      "spread": 2.4,
      "seed": 818
    }
  },
  "spotlight": [
    {
      "x": -2.5,
      "y": -2,
      "z": 4,
      "color": "#bcefff",
      "intensity": 2.2,
      "shadowRadius": 5
    },
    {
      "x": 2.8,
      "y": 0,
      "z": 3,
      "color": "#879cff",
      "intensity": 1.1,
      "shadowRadius": 5,
      "castShadow": false
    }
  ],
  "render": {
    "material": "standard",
    "pixelRatio": 2,
    "shadows": true,
    "shadowMapSize": 2048,
    "softboxShadowCount": 1,
    "detailShadows": true,
    "continuous": false,
    "showFps": true
  },
  "physics": {
    "dropHeight": 0,
    "tilt": {
      "x": 0,
      "y": 0,
      "z": 0
    }
  }
}
  },
  {
    name: "Gainboy",
    config: {
      constants: { "bodyColor": "#fff" },
      body: {
        width: 2.5, height: 4.0, depth: 0.6, corner: 0.2, bevel: 0.3, cornerSegments: 10, bevelSegments: 10,
        material: {color: "bodyColor", roughness: 0.4, metalness: 0.0, opacity:1.0}
      },
      buttons: [
        { x: -0.85, y: -0.65, width: 0.22, length: 0.22, height: 0.05, material: { color: "#222", roughness: 0.4, metalness: 0.25 }},
        { x: -0.60, y: -0.90},
        { x: -0.60, y: -0.40},
        { x: -0.35, y: -0.65},
        { label: "A",  labelColor: "#11b", labelSize: 0.2, labelPosition: "below", x: 0.5, y: -0.75, width: 0.25, length: 0.25, height: 0.05, roundedness: 1.0, material: { color: "#f15", roughness: 0.4, metalness: 0.25 }},
        { label: "B",  x: 0.9, y: -0.55},
        { label: "SELECT", labelSize: 0.15, x: -0.25, y: -1.5, width: 0.3, length: 0.1,  material: { color: "#999", roughness: 0.4, metalness: 0.0 }},
        { label: "START",  x: 0.25, y: -1.5}
      ],
      labels: [
        {
          text: "Intendo GAINBOY", font: "Arial", fontsize: 16, fontweight: "600", align: "left",
          x: -0.9, y: -0.0,
          material: { color: "#11b", roughness: 0.4, metalness: 0.35 }
        }
      ],
      lcd: {
        x: 0.0, y: 0.9, width: 1.8, height: 1.6, bezel: 0.1,
        bezelColor: "#667", roundedness: 0.1,
        text: "\nlet's\nplay\n", textColor: "#252",
        backgroundColor: "#8d7", material: { roughness: 0.01, metalness: 0.0 }
      },

      surface: {z: -0.001, material: { color: "#5af" }, texture: { pattern: "dots", size: 0.5, width: 0.25, color: "#59f"}},
      skybox: { color: "#b8b", intensity: 1.0, radius: 40},
      spotlight: [{x: 0, y: -2, z: 3, color: "#fff", intensity: 2, shadowRadius: 5}],
      render: {
        material: "standard",
        pixelRatio: 2.0,
        shadows: true,
        shadowMapSize: 2048,
        softboxShadowCount: 2,
        detailShadows: true,
        continuous: false,
        showFps: true,
      },
      physics: {
        dropHeight: 0.0,
        tilt: { x: 0.0, y: 0.0, z: 0.0 },
        restitution: 0.28,
        friction: 0.15,
        gravity: { x: 0, y: -9.82, z: 0 }
      }
    }
  }
];
