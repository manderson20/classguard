// The same app has another ID on a Mac, a Windows PC and a Linux PC. When a
// teacher blocks one of these in a mixed class, it is blocked on all of them, and
// one that may stay open during a lockdown test may on all of them.
// Each row: Mac, Windows, Linux. Apps that aren't here are blocked by their own ID.
const FAMILIES = [
  [['com.google.Chrome'], ['chrome.exe'], ['chrome']],
  [['com.apple.calculator'], ['calculatorapp.exe', 'calculator.exe', 'calc.exe'], ['gnome-calculator', 'kcalc', 'mate-calc', 'galculator', 'xcalc']],
  [['org.mozilla.firefox'], ['firefox.exe'], ['firefox', 'firefox-esr', 'firefox-bin']],
  [['com.microsoft.edgemac'], ['msedge.exe'], ['msedge']],
  [['com.microsoft.Word'], ['winword.exe'], []],
  [['com.microsoft.Excel'], ['excel.exe'], []],
  [['com.microsoft.Powerpoint'], ['powerpnt.exe'], []],
  [['com.microsoft.onenote.mac'], ['onenote.exe'], []],
  [['com.microsoft.Outlook'], ['outlook.exe', 'olk.exe'], []],
  [['com.microsoft.teams2', 'com.microsoft.teams'], ['ms-teams.exe', 'teams.exe'], ['teams', 'teams-for-linux']],
  [['us.zoom.xos'], ['zoom.exe'], ['zoom']],
  [['com.hnc.Discord'], ['discord.exe'], ['discord']],
  [['com.spotify.client'], ['spotify.exe'], ['spotify']],
  [['com.valvesoftware.steam'], ['steam.exe', 'steamwebhelper.exe'], ['steam', 'steamwebhelper']],
  [['com.roblox.RobloxPlayer'], ['robloxplayerbeta.exe'], ['sober']],
  [['com.mojang.minecraftlauncher'], ['minecraftlauncher.exe', 'minecraft.exe', 'minecraft.windows.exe'], ['minecraft-launcher']],
  [['com.microsoft.VSCode'], ['code.exe'], ['code']],
  [['com.tinyspeck.slackmacgap'], ['slack.exe'], ['slack']],
  [['net.whatsapp.WhatsApp'], ['whatsapp.exe', 'whatsapp.root.exe'], []],
  [['com.openai.chat'], ['chatgpt.exe'], []],
  [['com.anthropic.claudefordesktop'], ['claude.exe'], []],
  [['org.videolan.vlc'], ['vlc.exe'], ['vlc']],
  [['org.libreoffice.script'], ['soffice.bin', 'soffice.exe'], ['soffice.bin', 'oosplash']],
].map(([mac, windows, linux]) => ({ mac, windows, linux, all: [...mac, ...windows, ...linux] }));

const byId = new Map(FAMILIES.flatMap(f => f.all.map(id => [id.toLowerCase(), f])));

// The IDs on this system for an app that was chosen on any.
function idsFor(appId, system) {
  const family = byId.get(appId.toLowerCase());
  return [...new Set([appId, ...(family?.[system] || [])])];
}

// One ID for the same app on every system, for a list with each app once.
const mainId = (appId) => byId.get(appId.toLowerCase())?.all[0] || appId;

module.exports = { idsFor, mainId };
