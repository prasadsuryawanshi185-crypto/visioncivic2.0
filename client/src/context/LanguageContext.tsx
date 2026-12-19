import React, { createContext, useContext, useState } from 'react';

export type LangCode = 'EN' | 'HI' | 'KN';

const DICTIONARY: Record<LangCode, Record<string, string>> = {
  EN: {
    brandSub: 'Predictive Civic OS',
    groupCore: 'Core Platform',
    groupRoles: 'Role Dashboards',
    groupIntel: 'Smart City Intelligence',
    navOverview: 'Overview',
    navReport: 'Report Issue (AI)',
    navMap: 'Interactive City Map',
    navPublic: 'Public Transparency',
    navAuthority: 'Authority Command',
    navCitizen: 'Citizen Portal',
    navContractor: 'Contractor Ops',
    navPredict: 'Predict & Root-Cause',
    navMonsoon: 'Monsoon Mode',
    navWards: 'Ward Health Scores',
    navEmergency: 'Emergency Routes',
    navCopilot: 'AI Copilot',
    headerTitle: 'Smart Civic Infrastructure Platform',
    signIn: 'Sign In',
    switchRole: 'Sign In / Switch Role',
  },
  HI: {
    brandSub: 'स्मार्ट नागरिक संचालन',
    groupCore: 'मुख्य मंच',
    groupRoles: 'भूमिका डैशबोर्ड',
    groupIntel: 'स्मार्ट सिटी बुद्धिमत्ता',
    navOverview: 'अवलोकन',
    navReport: 'शिकायत दर्ज करें (AI)',
    navMap: 'सिटी मैप',
    navPublic: 'सार्वजनिक पारदर्शिता',
    navAuthority: 'अधिकारी कमांड',
    navCitizen: 'नागरिक पोर्टल',
    navContractor: 'ठेकेदार कार्य',
    navPredict: 'पूर्वानुमान और मूल कारण',
    navMonsoon: 'मानसून मोड',
    navWards: 'वार्ड स्वास्थ्य स्कोर',
    navEmergency: 'आपातकालीन मार्ग',
    navCopilot: 'AI कोपायलट',
    headerTitle: 'स्मार्ट नागरिक अवसंरचना मंच',
    signIn: 'लॉग इन करें',
    switchRole: 'लॉग इन / भूमिका बदलें',
  },
  KN: {
    brandSub: 'ಸ್ಮಾರ್ಟ್ ನಾಗರಿಕ ವೇದಿಕೆ',
    groupCore: 'ಮುಖ್ಯ ವೇದಿಕೆ',
    groupRoles: 'ಪಾತ್ರ ಡ್ಯಾಶ್‌ಬೋರ್ಡ್',
    groupIntel: 'ಸ್ಮಾರ್ಟ್ ಸಿಟಿ ಬುದ್ಧಿವಂತಿಕೆ',
    navOverview: 'ಅವಲೋಕನ',
    navReport: 'ಸಮಸ್ಯೆ ವರದಿ (AI)',
    navMap: 'ನಗರ ನಕ್ಷೆ',
    navPublic: 'ಸಾರ್ವಜನಿಕ ಪಾರದರ್ಶಕತೆ',
    navAuthority: 'ಅಧಿಕಾರಿ ಕೇಂದ್ರ',
    navCitizen: 'ನಾಗರಿಕ ಪೋರ್ಟಲ್',
    navContractor: 'ಗುತ್ತಿಗೆದಾರ ಕಾರ್ಯಾಚರಣೆ',
    navPredict: 'ಭವಿಷ್ಯ ಮತ್ತು ಮೂಲ ಕಾರಣ',
    navMonsoon: 'ಮಾನ್ಸೂನ್ ಮೋಡ್',
    navWards: 'ವಾರ್ಡ್ ಆರೋಗ್ಯ ಸ್ಕೋರ್',
    navEmergency: 'ತುರ್ತು ಮಾರ್ಗಗಳು',
    navCopilot: 'AI ಕೋಪೈಲಟ್',
    headerTitle: 'ಸ್ಮಾರ್ಟ್ ನಾಗರಿಕ ಮೂಲಸೌಕರ್ಯ ವೇದಿಕೆ',
    signIn: 'ಸೈನ್ ಇನ್',
    switchRole: 'ಸೈನ್ ಇನ್ / ಪಾತ್ರ ಬದಲಿಸಿ',
  },
};

interface LanguageContextValue {
  lang: LangCode;
  setLang: (l: LangCode) => void;
  t: (key: string) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'EN',
  setLang: () => {},
  t: (k) => k,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<LangCode>(() => {
    const saved = localStorage.getItem('civicsense_lang');
    return saved === 'HI' || saved === 'KN' ? saved : 'EN';
  });

  const setLang = (next: LangCode) => {
    setLangState(next);
    localStorage.setItem('civicsense_lang', next);
  };

  const t = (key: string) => DICTIONARY[lang][key] || DICTIONARY.EN[key] || key;

  return <LanguageContext.Provider value={{ lang, setLang, t }}>{children}</LanguageContext.Provider>;
};

export const useLanguage = () => useContext(LanguageContext);
