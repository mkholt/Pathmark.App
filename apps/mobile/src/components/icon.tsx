import { Image } from 'expo-image';
import locate from '@/maps/locate-fixed.svg';
import mapKey from '@/icons/key.svg';
import close from '@/icons/close.svg';
import refresh from '@/icons/refresh.svg';
import map from '@/icons/map.svg';
import join from '@/icons/join.svg';
import walk from '@/icons/walk.svg';
import upload from '@/icons/upload.svg';
import share from '@/icons/share.svg';
import trash from '@/icons/trash.svg';
import signOut from '@/icons/sign-out.svg';
import privacy from '@/icons/privacy.svg';
import terms from '@/icons/terms.svg';
import debug from '@/icons/debug.svg';
import preferences from '@/icons/preferences.svg';
import start from '@/icons/start.svg';
import stop from '@/icons/stop.svg';
import save from '@/icons/save.svg';
import edit from '@/icons/edit.svg';
import next from '@/icons/next.svg';
import account from '@/icons/account.svg';
import link from '@/icons/link.svg';
import download from '@/icons/download.svg';
import copy from '@/icons/copy.svg';
import help from '@/icons/help.svg';
import folder from '@/icons/folder.svg';

const icons = {
  locate,
  key: mapKey,
  close,
  refresh,
  map,
  join,
  walk,
  upload,
  share,
  trash,
  signOut,
  privacy,
  terms,
  debug,
  preferences,
  start,
  stop,
  save,
  edit,
  next,
  account,
  link,
  download,
  copy,
  help,
  folder,
};
export type IconName = keyof typeof icons;
export function Icon({ name, color, size = 20 }: { name: IconName; color: string; size?: number }) {
  return (
    <Image
      accessible={false}
      importantForAccessibility="no"
      source={icons[name]}
      tintColor={color}
      style={{ width: size, height: size }}
    />
  );
}
