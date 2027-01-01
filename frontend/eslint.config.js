import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import titleCase from './eslint-rules/title-case.js';

export default [
  { ignores: ['dist/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      // Only the long-standing, stable rules-of-hooks pair -- newer major
      // versions of this plugin bundle a much stricter, React-Compiler-
      // oriented "recommended" set (purity, set-state-in-effect, etc.) that
      // flags plenty of completely normal, working React code as errors.
      // This codebase doesn't target the React Compiler, so those don't apply.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      'no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  {
    // Pages whose names haven't been reviewed yet are left out. Take a page
    // off the list once its names are in Title Case. New pages are checked.
    files: ['src/**/*.jsx'],
    ignores: [
      'src/pages/PenaltyBox.jsx',
      'src/pages/Wallboard.jsx',
      'src/pages/admin/AiChatDetailPage.jsx',
      'src/pages/admin/AiChatsPage.jsx',
      'src/pages/admin/AiPage.jsx',
      'src/pages/admin/BackupPage.jsx',
      'src/pages/admin/BellSchedulePage.jsx',
      'src/pages/admin/BlocklistsPage.jsx',
      'src/pages/admin/BrowserHistoryPage.jsx',
      'src/pages/admin/ClassPulseAdminPage.jsx',
      'src/pages/admin/ContentCategories.jsx',
      'src/pages/admin/CustomRolesPage.jsx',
      'src/pages/admin/DeviceViewAuditPage.jsx',
      'src/pages/admin/DhcpManagement.jsx',
      'src/pages/admin/DhcpV6Management.jsx',
      'src/pages/admin/DnsLogs.jsx',
      'src/pages/admin/DnsRecordsPage.jsx',
      'src/pages/admin/FilterGroupsPage.jsx',
      'src/pages/admin/GroupsPage.jsx',
      'src/pages/admin/HaPage.jsx',
      'src/pages/admin/ImpersonationAuditPage.jsx',
      'src/pages/admin/ImportWebsitesPage.jsx',
      'src/pages/admin/IntegrationsPage.jsx',
      'src/pages/admin/IpamFullPage.jsx',
      'src/pages/admin/LostMacs.jsx',
      'src/pages/admin/LostModePage.jsx',
      'src/pages/admin/NetworkDeviceDetail.jsx',
      'src/pages/admin/NetworkPage.jsx',
      'src/pages/admin/NetworkToolsPage.jsx',
      'src/pages/admin/NtpPage.jsx',
      'src/pages/admin/PassiveModePage.jsx',
      'src/pages/admin/PhoneSystemPage.jsx',
      'src/pages/admin/PoliciesPage.jsx',
      'src/pages/admin/PolicyEditor.jsx',
      'src/pages/admin/PolicySimulator.jsx',
      'src/pages/admin/RadiusPage.jsx',
      'src/pages/admin/RosterPage.jsx',
      'src/pages/admin/SafetyAlertsPage.jsx',
      'src/pages/admin/SchoolFiltersPage.jsx',
      'src/pages/admin/ScreenshotsPage.jsx',
      'src/pages/admin/SettingsPage.jsx',
      'src/pages/admin/SiteReviewPage.jsx',
      'src/pages/admin/SystemUpdatesPage.jsx',
      'src/pages/admin/UnblockRequestsPage.jsx',
      'src/pages/admin/UnblurredPicturesPage.jsx',
      'src/pages/admin/VpnPage.jsx',
      'src/pages/admin/WindowsImportPage.jsx',
      'src/pages/admin/infoseciq/InfosecIqLearners.jsx',
      'src/pages/fleet/FleetCrossSync.jsx',
      'src/pages/fleet/FleetMacApp.jsx',
      'src/pages/fleet/FleetPcApp.jsx',
      'src/pages/fleet/FleetUnprotected.jsx',
      'src/pages/fleet/MacAppUse.jsx',
      'src/pages/fleet/MacAppUseMode.jsx',
      'src/pages/fleet/MacLocationMode.jsx',
      'src/pages/fleet/OverrideCodes.jsx',
      // Student screens are written as sentences.
      'src/pages/classpulse/StudentJoin.jsx',
    ],
    plugins: { classguard: { rules: { 'title-case': titleCase } } },
    rules: { 'classguard/title-case': 'error' },
  },
];
