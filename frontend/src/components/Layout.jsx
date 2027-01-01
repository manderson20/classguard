import { useEffect, useRef, useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation, matchPath } from 'react-router';
import { Icon as MdiIcon } from '@mdi/react';
import {
  mdiViewDashboardOutline,
  mdiChartLine,
  mdiAccountMultipleOutline,
  mdiFileDocumentOutline,
  mdiFileTreeOutline,
  mdiAccountGroupOutline,
  mdiFormatListBulletedSquare,
  mdiChartBar,
  mdiShieldOutline,
  mdiTagOutline,
  mdiFileImportOutline,
  mdiShieldSearch,
  mdiImageOutline,
  mdiCameraOutline,
  mdiLockOutline,
  mdiLock,
  mdiHumanMaleBoard, mdiRobotOutline, mdiSchoolOutline,
  mdiForumOutline,
  mdiIpNetworkOutline,
  mdiDnsOutline,
  mdiServerOutline,
  mdiSitemap,
  mdiSwapHorizontal,
  mdiClockOutline,
  mdiPuzzleOutline,
  mdiAccountSyncOutline,
  mdiCogOutline,
  mdiHomeOutline,
  mdiFlagOutline,
  mdiFilterOutline,
  mdiLogoutVariant,
  mdiEmailOutline,
  mdiPhoneOutline,
  mdiChatOutline,
  mdiHistory,
  mdiPulse,
  mdiEyeOutline,
  mdiVpn,
  mdiAccountKeyOutline,
  mdiBellAlertOutline,
  mdiIncognito,
  mdiBackupRestore,
  mdiShieldAlertOutline,
  mdiClipboardTextMultipleOutline,
  mdiLaptopOff,
  mdiWifiAlert,
  mdiHelpCircleOutline,
  mdiNetworkOutline,
  mdiLaptop,
  mdiKeyVariant,
  mdiSync,
  mdiUpdate,
  mdiTablet,
  mdiWifiOff,
  mdiCalendarClock,
  mdiMonitor,
  mdiShieldCheckOutline,
  mdiPresentationPlay,
  mdiBookOpenOutline,
  mdiChevronRight,
  mdiDockLeft,
  mdiFormatListBulleted,
  mdiMenu,
  mdiClose,
} from '@mdi/js';
import logo from '../assets/logo.png';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { UpdateStatusBar } from './UpdateProgress';
import NoAccess from './NoAccess';
import ClassStrip from './classes/ClassStrip';
import { PAGE_ACCESS, hasAccess } from '../lib/access';
import useHelpArticle from '../lib/useHelpArticle';
import useSmallScreen from '../lib/useSmallScreen';
import { version } from '../../package.json';

