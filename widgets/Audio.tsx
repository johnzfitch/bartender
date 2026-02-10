import GLib from "gi://GLib"
import Gdk from "gi://Gdk?version=4.0"
import { createState, onCleanup } from "ags"
import { execAsync } from "ags/process"
import AudioControlService from "../services/audioctl"

type AudioMode = "speakers" | "headphones" | "both" | "muted"

export default function Audio() {
  const [mode, setMode] = createState<AudioMode>("speakers")
  const [icon, setIcon] = createState("audio-speakers-symbolic")

  const audioCtl = AudioControlService.get_default()

  async function refresh(): Promise<void> {
    if (!audioCtl.initialized) return
    try {
      const speakerCtl = audioCtl.speakerControl
      const headphoneCtl = audioCtl.headphoneControl

      const speakerOn = await audioCtl.getControlState(speakerCtl)
      const headphoneOn = await audioCtl.getControlState(headphoneCtl)

      let newMode: AudioMode
      if (speakerOn && headphoneOn) {
        newMode = "both"
      } else if (speakerOn) {
        newMode = "speakers"
      } else if (headphoneOn) {
        newMode = "headphones"
      } else {
        newMode = "muted"
      }

      setMode(newMode)
      setIcon(getIcon(newMode))
    } catch (e) {
      console.error("Audio status error:", e)
    }
  }

  function getIcon(m: AudioMode): string {
    switch (m) {
      case "speakers":
        return "audio-speakers-symbolic"
      case "headphones":
        return "audio-headphones-symbolic"
      case "both":
        return "audio-card-symbolic"
      case "muted":
        return "audio-volume-muted-symbolic"
    }
  }

  function getTooltip(m: AudioMode): string {
    const labels = {
      speakers: "Speakers only",
      headphones: "Headphones only",
      both: "Speakers + Headphones",
      muted: "Audio muted",
    }
    return labels[m]
  }

  async function toggle(): Promise<void> {
    const current = mode()
    const speakerCtl = audioCtl.speakerControl
    const headphoneCtl = audioCtl.headphoneControl

    // Cycle: speakers -> headphones -> both -> muted -> speakers
    let newMode: AudioMode
    switch (current) {
      case "speakers":
        newMode = "headphones"
        break
      case "headphones":
        newMode = "both"
        break
      case "both":
        newMode = "muted"
        break
      case "muted":
        newMode = "speakers"
        break
    }

    try {
      // Ensure Master is always on (global control on some systems)
      // Only do this if Master exists and is not our speaker/headphone control
      const masterExists = await audioCtl.getControlState("Master").catch(() => null)
      if (masterExists !== null && speakerCtl !== "Master" && headphoneCtl !== "Master") {
        await audioCtl.setControlState("Master", "on").catch(() => {})
      }

      switch (newMode) {
        case "speakers":
          await audioCtl.setControlState(speakerCtl, "on")
          await audioCtl.setControlState(headphoneCtl, "off")
          break
        case "headphones":
          await audioCtl.setControlState(speakerCtl, "off")
          await audioCtl.setControlState(headphoneCtl, "on")
          break
        case "both":
          await audioCtl.setControlState(speakerCtl, "on")
          await audioCtl.setControlState(headphoneCtl, "on")
          break
        case "muted":
          await audioCtl.setControlState(speakerCtl, "off")
          await audioCtl.setControlState(headphoneCtl, "off")
          break
      }

      setMode(newMode)
      setIcon(getIcon(newMode))
    } catch (e) {
      console.error("Audio toggle error:", e)
    }
  }

  // Initial refresh and polling
  refresh()
  const timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 2000, () => {
    refresh()
    return GLib.SOURCE_CONTINUE
  })

  onCleanup(() => {
    GLib.source_remove(timer)
  })

  return (
    <button
      cssClasses={mode((m) => ["audio", m])}
      tooltipText={mode((m) => getTooltip(m))}
      onClicked={() => toggle()}
      cursor={Gdk.Cursor.new_from_name("pointer", null)}
    >
      <image iconName={icon} />
    </button>
  )
}
