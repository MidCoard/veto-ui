import { FButton } from '@focess/ui';
import { shallowRef, defineComponent } from 'vue';

import { useI18n } from '../../i18n/I18nContext';
import type { MessageKey } from '../../i18n/en';
import PatternsTab from '../inspector/PatternsTab';
import CredentialsSection from './CredentialsSection';
import ModelTiersSection from './ModelTiersSection';
import PluginsSection from './PluginsSection';
import PreferencesSection from './PreferencesSection';

/**
 * SettingsView — full-page settings, swapped in at the App root (no router).
 * Left: section nav; right: section content. Preferences first (everyday
 * controls); Patterns reuses the inspector's PatternsTab unchanged.
 */
type SettingsSection = 'preferences' | 'patterns' | 'modelTiers' | 'credentials' | 'plugins';

const sections: { id: SettingsSection; labelKey: MessageKey }[] = [
  { id: 'preferences', labelKey: 'settings.section.preferences' },
  { id: 'patterns', labelKey: 'inspector.patterns' },
  { id: 'modelTiers', labelKey: 'settings.section.modelTiers' },
  { id: 'plugins', labelKey: 'plugins.manage' },
  { id: 'credentials', labelKey: 'settings.section.credentials' },
];

const SettingsView = defineComponent(
  () => {
    const content = shallowRef<HTMLElement | null>(null);
    const activeState = shallowRef<SettingsSection>('preferences');
    return () => {
      const { t } = useI18n();
      const active = activeState.value;

      return (
        <div class="flex-1 flex flex-col sm:flex-row min-h-0 min-w-0">
          {/* Section nav */}
          <aside class="sm:w-48 md:w-56 shrink-0 border-b sm:border-b-0 sm:border-r border-rule bg-panel p-2 sm:p-3">
            <div class="hidden sm:block px-3 py-2 mb-2 font-semibold">{t('settings.title')}</div>
            <nav
              aria-label={t('settings.title')}
              class="settings-nav flex flex-wrap gap-1 sm:flex-col sm:flex-nowrap"
            >
              {sections.map((section) => (
                <FButton
                  variant="ghost"
                  size="sm"
                  key={section.id}
                  onClick={() => {
                    if (activeState.value === section.id) return;
                    activeState.value = section.id;
                    if (content.value) content.value.scrollTop = 0;
                  }}
                  aria-current={active === section.id}
                  class="shrink-0"
                >
                  {t(section.labelKey)}
                </FButton>
              ))}
            </nav>
          </aside>

          {/* Section content */}
          <main ref={content} id="main-content" tabindex={-1} class="flex-1 overflow-y-auto min-w-0 min-h-0">
            <div class="max-w-4xl mx-auto px-3 sm:px-6 py-4 sm:py-6">
              <h1 class="text-xl font-semibold mb-4">
                {t(sections.find((section) => section.id === active)?.labelKey ?? 'settings.title')}
              </h1>
              {active === 'preferences' && <PreferencesSection />}
              {active === 'patterns' && <PatternsTab />}
              {active === 'modelTiers' && <ModelTiersSection />}
              {active === 'plugins' && <PluginsSection />}
              {active === 'credentials' && <CredentialsSection />}
            </div>
          </main>
        </div>
      );
    };
  },
  { name: 'SettingsView', inheritAttrs: false },
);

export default SettingsView;
