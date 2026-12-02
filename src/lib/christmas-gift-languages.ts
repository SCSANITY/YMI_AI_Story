export const giftLanguageOptions = [
  { value: 'en', label: 'English', short: 'EN', production: 'English' },
  { value: 'zh-Hant', label: '繁體中文', short: '繁中', production: 'Traditional Chinese' },
  { value: 'zh-Hans', label: '简体中文', short: '简中', production: 'Simplified Chinese' },
  { value: 'es', label: 'Español · Spanish', short: 'ES', production: 'Spanish' },
  { value: 'fr', label: 'Français · French', short: 'FR', production: 'French' },
  { value: 'de', label: 'Deutsch · German', short: 'DE', production: 'German' },
] as const

export function giftLanguage(code: unknown) {
  return giftLanguageOptions.find(option => option.value === code)
}
