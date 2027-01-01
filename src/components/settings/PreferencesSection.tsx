import { FCard, FSegmented, FSwitch } from '@focess/ui';
import { useI18n } from '../../i18n/I18nContext';
import { setTheme, useTheme } from '../../lib/theme';
import BackendAddressControl from '../BackendAddressControl';

const languages = [
  { value: 'zh-CN', label: '中文' },
  { value: 'en', label: 'English' },
];

const PreferencesSection = () => {
  const { lang, setLang, t } = useI18n();
  const theme = useTheme();

  return (
    <div class="space-y-4">
      <FCard class="preference-controls">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <span>{t('prefs.language')}</span>
          <FSegmented
            label={t('prefs.language')}
            modelValue={lang}
            options={languages}
            onUpdate:modelValue={(next: string | number) => {
              if (next === 'en' || next === 'zh-CN') setLang(next);
            }}
          />
        </div>
        <div class="appearance-switch">
          <FSwitch
            label={t('prefs.darkMode')}
            modelValue={theme === 'dark'}
            onUpdate:modelValue={(enabled: boolean) => setTheme(enabled ? 'dark' : 'light')}
          />
        </div>
      </FCard>
      <FCard class="backend-connection">
        <BackendAddressControl />
      </FCard>
    </div>
  );
};

export default PreferencesSection;
