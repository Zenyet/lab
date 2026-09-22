import type { DesktopSettings } from '../../main/config-env'

export class SettingsSaveError extends Error {
  constructor() { super('配置未被桌面应用保存，请完全退出并重新启动应用后重试。') }
}

// An older main process can silently drop fields added by a newer renderer.
// Confirm the reply before treating a draft as saved; never include values in errors.
export function confirmSettingsSaved(next: DesktopSettings, patch: DesktopSettings, unset: readonly string[] = []) {
  if (!next || Object.entries(patch).some(([key, value]) => value?.trim() && next[key] !== value.trim())
    || unset.some(key => Object.hasOwn(next, key))) throw new SettingsSaveError()
}
