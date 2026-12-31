/**
 * Words of the alerts panel (PushSubscriptionManager.tsx). A table of its own:
 * the bell is on every page and the panel one press away; translations.ts is
 * far heavier than both.
 */
import type { Locale } from '../i18n/locales';

export interface AlertsText {
  bell: string; bellOn: string; title: string; close: string; blocked: string; install: string; about: string;
  edition: string; editionNote: string; breaking: string; daily: string; topics: string; /** The names followed by themselves: only what is urgent is told of them. */ names: string; all: string; none: string;
  /** The topic of the page and what the reader has already chosen. */ yours: string; found: string; filter: string; nothing: string;
  loading: string; failed: string; retry: string; pickOne: string; error: string;
  enable: string; enabling: string; save: string; saving: string; stop: string;
  domains: Record<string, string>;
}

export const ALERTS_TEXT: Record<Locale, AlertsText> = {
  en: {
    bell: 'Turn on alerts', bellOn: 'Your alerts', title: 'Alerts in this browser', close: 'Close',
    install: 'On an iPhone or iPad, alerts work from the Home Screen: in Safari, press Share, then "Add to Home Screen". Open Watchboard from there and press the bell again.',
    blocked: 'Your browser blocks alerts from this site. Allow them in its settings and reload the page.',
    edition: 'The daily edition', editionNote: 'One alert a day, when it is out.',
    about: 'About the topics below', breaking: 'Urgent news', daily: 'Every update',
    topics: 'Topics', names: 'Names you follow (urgent news only)', all: 'All', none: 'None', yours: 'This page and what you follow', found: 'Found', filter: 'Find a topic', nothing: 'No topic is called that.', loading: 'Loading topics…', failed: 'The topics could not be loaded.', retry: 'Try again',
    pickOne: 'Choose the daily edition or at least one topic.', error: 'That did not work. Check your connection and try again.',
    enable: 'Turn on alerts', enabling: 'Turning on…', save: 'Save', saving: 'Saving…', stop: 'Turn off alerts',
    domains: { conflict: 'Conflict', security: 'Security', governance: 'Government', disaster: 'Disasters', 'human-rights': 'Human rights', science: 'Science', space: 'Space', economy: 'Economy', culture: 'Culture', history: 'History', other: 'Other' },
  },
  es: {
    bell: 'Activar avisos', bellOn: 'Tus avisos', title: 'Avisos en este navegador', close: 'Cerrar',
    install: 'En iPhone o iPad los avisos funcionan desde la pantalla de inicio: en Safari, toca Compartir y luego «Agregar a inicio». Abre Watchboard desde ahí y vuelve a tocar la campana.',
    blocked: 'Tu navegador bloquea los avisos de este sitio. Permítelos en su configuración y vuelve a cargar la página.',
    edition: 'La edición del día', editionNote: 'Un solo aviso al día, cuando sale.',
    about: 'De los temas de abajo', breaking: 'Noticias urgentes', daily: 'Cada actualización',
    topics: 'Temas', names: 'Nombres que sigues (solo lo urgente)', all: 'Todos', none: 'Ninguno', yours: 'Esta página y lo que sigues', found: 'Encontrados', filter: 'Buscar un tema', nothing: 'Ningún tema se llama así.', loading: 'Cargando temas…', failed: 'No se pudieron cargar los temas.', retry: 'Reintentar',
    pickOne: 'Elige la edición del día o al menos un tema.', error: 'No funcionó. Revisa tu conexión e inténtalo de nuevo.',
    enable: 'Activar avisos', enabling: 'Activando…', save: 'Guardar', saving: 'Guardando…', stop: 'Desactivar avisos',
    domains: { conflict: 'Conflicto', security: 'Seguridad', governance: 'Gobierno', disaster: 'Desastres', 'human-rights': 'Derechos humanos', science: 'Ciencia', space: 'Espacio', economy: 'Economía', culture: 'Cultura', history: 'Historia', other: 'Otros' },
  },
  fr: {
    bell: 'Activer les alertes', bellOn: 'Vos alertes', title: 'Alertes dans ce navigateur', close: 'Fermer',
    install: 'Sur iPhone ou iPad, les alertes fonctionnent depuis l’écran d’accueil : dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Ouvrez Watchboard de là et touchez de nouveau la cloche.',
    blocked: 'Votre navigateur bloque les alertes de ce site. Autorisez-les dans ses réglages et rechargez la page.',
    edition: 'L’édition du jour (en anglais)', editionNote: 'Une seule alerte par jour, à sa parution.',
    about: 'Sur les sujets ci-dessous', breaking: 'Nouvelles urgentes', daily: 'Chaque mise à jour',
    topics: 'Sujets', names: 'Noms que vous suivez (urgences seulement)', all: 'Tous', none: 'Aucun', yours: 'Cette page et ce que vous suivez', found: 'Trouvés', filter: 'Chercher un sujet', nothing: 'Aucun sujet ne porte ce nom.', loading: 'Chargement des sujets…', failed: 'Les sujets n’ont pas pu être chargés.', retry: 'Réessayer',
    pickOne: 'Choisissez l’édition du jour ou au moins un sujet.', error: 'Cela n’a pas fonctionné. Vérifiez votre connexion et réessayez.',
    enable: 'Activer les alertes', enabling: 'Activation…', save: 'Enregistrer', saving: 'Enregistrement…', stop: 'Désactiver les alertes',
    domains: { conflict: 'Conflit', security: 'Sécurité', governance: 'Gouvernement', disaster: 'Catastrophes', 'human-rights': 'Droits humains', science: 'Science', space: 'Espace', economy: 'Économie', culture: 'Culture', history: 'Histoire', other: 'Autres' },
  },
  pt: {
    bell: 'Ativar avisos', bellOn: 'Seus avisos', title: 'Avisos neste navegador', close: 'Fechar',
    install: 'No iPhone ou iPad, os avisos funcionam a partir da tela de início: no Safari, toque em Compartilhar e em “Adicionar à Tela de Início”. Abra o Watchboard por ali e toque no sino de novo.',
    blocked: 'Seu navegador bloqueia os avisos deste site. Permita-os nas configurações e recarregue a página.',
    edition: 'A edição do dia (em inglês)', editionNote: 'Um só aviso por dia, quando sai.',
    about: 'Sobre os temas abaixo', breaking: 'Notícias urgentes', daily: 'Cada atualização',
    topics: 'Temas', names: 'Nomes que você segue (só o urgente)', all: 'Todos', none: 'Nenhum', yours: 'Esta página e o que você segue', found: 'Encontrados', filter: 'Buscar um tema', nothing: 'Nenhum tema tem esse nome.', loading: 'Carregando temas…', failed: 'Não foi possível carregar os temas.', retry: 'Tentar de novo',
    pickOne: 'Escolha a edição do dia ou pelo menos um tema.', error: 'Não funcionou. Verifique sua conexão e tente de novo.',
    enable: 'Ativar avisos', enabling: 'Ativando…', save: 'Salvar', saving: 'Salvando…', stop: 'Desativar avisos',
    domains: { conflict: 'Conflito', security: 'Segurança', governance: 'Governo', disaster: 'Desastres', 'human-rights': 'Direitos humanos', science: 'Ciência', space: 'Espaço', economy: 'Economia', culture: 'Cultura', history: 'História', other: 'Outros' },
  },
};
