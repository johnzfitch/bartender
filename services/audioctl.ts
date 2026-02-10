import { execAsync } from "ags/process"
import ConfigService from "./config"

interface AudioControl {
  name: string
  type: "speaker" | "headphone" | "unknown"
}

class AudioControlService {
  private static _instance: AudioControlService | null = null

  private _speakerControl: string = "Line Out"
  private _headphoneControl: string = "Headphone"
  private _audioCard: string = "0"
  private _initialized: boolean = false

  static get_default(): AudioControlService {
    if (!this._instance) {
      this._instance = new AudioControlService()
    }
    return this._instance
  }

  private constructor() {
    this._discoverControls()
  }

  get speakerControl(): string {
    return this._speakerControl
  }

  get headphoneControl(): string {
    return this._headphoneControl
  }

  get audioCard(): string {
    return this._audioCard
  }

  get initialized(): boolean {
    return this._initialized
  }

  private async _detectCard(): Promise<string> {
    try {
      const raw = await execAsync(["cat", "/proc/asound/cards"])
      const cardIndices: string[] = []
      for (const line of raw.split("\n")) {
        const match = line.match(/^\s*(\d+)\s+\[/)
        if (match) cardIndices.push(match[1])
      }

      if (cardIndices.length === 0) {
        console.warn("[AudioControl] No ALSA cards found, falling back to 0")
        return "0"
      }

      for (const idx of cardIndices) {
        try {
          const output = await execAsync(["amixer", "-c", idx, "scontrols"])
          const controls = this._parseControls(output)
          const hasPlayback = controls.some(c => c.type === "speaker" || c.type === "headphone")
          if (hasPlayback) {
            console.log(`[AudioControl] Auto-detected card ${idx}`)
            return idx
          }
        } catch {
          // Card exists but amixer failed — skip it
        }
      }

      console.warn("[AudioControl] No card with playback controls found, falling back to 0")
      return "0"
    } catch (e) {
      console.error("[AudioControl] Card detection failed:", e)
      return "0"
    }
  }

  private async _discoverControls(): Promise<void> {
    try {
      const config = ConfigService.get_default()
      const cardOverride = config.config.audio.card

      if (cardOverride !== undefined) {
        this._audioCard = String(cardOverride)
        console.log(`[AudioControl] Using config card override: ${this._audioCard}`)
      } else {
        this._audioCard = await this._detectCard()
      }

      // Get all controls from amixer
      const output = await execAsync(["amixer", "-c", this._audioCard, "scontrols"])
      const controls = this._parseControls(output)

      console.log(`[AudioControl] Found ${controls.length} controls:`, controls.map(c => c.name))

      // Find speaker control (exclude Master as it's a global control)
      // Priority order: Line Out > Speaker > Front > Surround > PCM
      const speakerPriority = ["line out", "speaker", "front", "surround", "pcm"]
      let speakerControl: string | null = null

      for (const priority of speakerPriority) {
        const match = controls.find(c => c.name.toLowerCase() === priority)
        if (match) {
          speakerControl = match.name
          break
        }
      }

      if (speakerControl) {
        this._speakerControl = speakerControl
        console.log(`[AudioControl] Speaker control: ${this._speakerControl}`)
      } else {
        console.warn("[AudioControl] No speaker control found, using default: Line Out")
      }

      // Find headphone control
      const headphoneMatches = controls.filter(c =>
        /^(headphone|hp)$/i.test(c.name)
      )
      if (headphoneMatches.length > 0) {
        this._headphoneControl = headphoneMatches[0].name
        console.log(`[AudioControl] Headphone control: ${this._headphoneControl}`)
      } else {
        console.warn("[AudioControl] No headphone control found, using default: Headphone")
      }

      this._initialized = true
    } catch (e) {
      console.error("[AudioControl] Failed to discover controls:", e)
      console.warn("[AudioControl] Using defaults: Line Out, Headphone")
      this._initialized = true
    }
  }

  private _parseControls(output: string): AudioControl[] {
    const controls: AudioControl[] = []
    const lines = output.split("\n")

    for (const line of lines) {
      // Format: Simple mixer control 'Line Out',0
      const match = line.match(/Simple mixer control '([^']+)'/)
      if (match) {
        const name = match[1]
        let type: "speaker" | "headphone" | "unknown" = "unknown"

        // Classify control type based on name
        if (/headphone|hp/i.test(name)) {
          type = "headphone"
        } else if (/line out|speaker|front|surround|pcm/i.test(name)) {
          type = "speaker"
        }

        controls.push({ name, type })
      }
    }

    return controls
  }

  async getControlState(controlName: string): Promise<boolean> {
    try {
      const output = await execAsync(["amixer", "-c", this._audioCard, "sget", controlName])
      return output.includes("[on]")
    } catch (e) {
      return false
    }
  }

  async setControlState(controlName: string, state: "on" | "off"): Promise<void> {
    try {
      const amixerState = state === "on" ? "unmute" : "mute"
      await execAsync(["amixer", "-c", this._audioCard, "sset", controlName, amixerState])
    } catch (e) {
      console.warn(`[AudioControl] Failed to set ${controlName} to ${state}:`, e)
    }
  }
}

export default AudioControlService
