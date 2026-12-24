import { Language } from './languages';

export interface AboutContent {
  overviewTitle: string;
  overviewText: string;
  copyright: string;
  licenseTitle: string;
  licenseText: string;
  references: string[];
  thanks: string[];
}

const EN: AboutContent = {
  overviewTitle: 'What it does',
  overviewText: `A live-set manager and sample librarian for the Roland SP-303, SP-404 (OG), SP-404SX / A, SP-404MK2 and SP-555.

Common to every module: build and organise a set, edit every pad parameter, convert audio to each machine's proprietary format, read real cards, and export to a card folder, a ZIP or a project file.

SP-404MK2 only: LOCAL / LIVE link over USB, pattern editor and playback, and the screen editor.`,
  copyright: '© 2026 Sébastien Charpiot. Licensed under GNU GPL v3.0 or later.',
  licenseTitle: 'GNU General Public License v3.0 or later',
  licenseText: `SP Architect is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

The source code is available at https://github.com/sound-sculpture/SP-Architect-App.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU General Public License for more details.

You remain responsible for backing up your projects and your cards before writing anything.

Everything runs locally. SP Architect collects no data, sends nothing to any server, and needs no account.

Roland and Boss are trademarks of their respective owners. SP Architect is not affiliated with or endorsed by Roland or Boss.`,
  references: [
    'SP-404MK2 protocol and USB implementation: TuscanPL/SparkyMK2 (GPL-3.0-or-later) — see NOTICE',
    'Roland SP-404MK2 — RFPD / RFWV project format: ConvertWithMoss, gsterlin/sp404mk2-tools, ciscoittech/sp404mk2-sample-agent',
    'Roland SP-404 OG — RDAC / WVCINFO0 format: community analysis and test-card dumps',
    'Roland SP-404SX / A — PAD_INFO.BIN: MatthewCallis/super-pads (MIT), Uttori data-tools',
    'Roland SP-303 — RDAC / SMPINFO0: community documentation and tools',
    'Libraries: React, Vite, Tailwind CSS, lucide-react, JSZip, Electron',
  ],
  thanks: [
    'Thank you to the beta testers: Owae.ga (thank you A LOT), Vinyl Sim Collective, 97Specials, Annawak, Flanders, Jesus Crise, Just Charly Brown, Mayaewk, Tohaj, Tsy and Zenover — for their field reports, cards, recordings and patience. Their feedback shaped this app.',
    'Thanks to the communities who documented these machines: SparkyMK2, super-pads, ConvertWithMoss and the SP-404 forums.',
  ],
};

const FR: AboutContent = {
  overviewTitle: 'Ce que fait l’application',
  overviewText: `Un gestionnaire de live set et un librarian pour SP-303, SP-404 (OG), SP-404SX / A, SP-404MK2 et SP-555.

Commun à tous les modules : préparer et organiser un set, régler chaque paramètre de pad, convertir l’audio au format propriétaire de chaque machine, lire de vraies cartes, puis exporter vers un dossier de carte, un ZIP ou un fichier projet.

Spécifique SP-404MK2 : lien LOCAL / LIVE en USB, éditeur et lecture de patterns, éditeur d’écrans.`,
  copyright: '© 2026 Sébastien Charpiot. Sous licence GNU GPL v3.0 ou ultérieure.',
  licenseTitle: 'Licence publique générale GNU v3.0 ou ultérieure',
  licenseText: `SP Architect est un logiciel libre : vous pouvez le redistribuer et/ou le modifier selon les termes de la Licence publique générale GNU publiée par la Free Software Foundation, soit la version 3 de la licence, soit (à votre choix) toute version ultérieure.

Le code source est disponible à l’adresse https://github.com/sound-sculpture/SP-Architect-App.

Ce programme est distribué dans l’espoir qu’il sera utile, mais SANS AUCUNE GARANTIE, sans même la garantie implicite de COMMERCIALISATION ou d’ADAPTATION À UN USAGE PARTICULIER. Consultez la Licence publique générale GNU pour plus de détails.

Vous restez responsable de la sauvegarde de vos projets et de vos cartes avant toute écriture.

Tout fonctionne en local. SP Architect ne collecte aucune donnée, n’envoie rien à aucun serveur et ne demande aucun compte.

Roland et Boss sont des marques de leurs propriétaires respectifs. SP Architect n’est ni affilié à Roland ou Boss, ni approuvé par eux.`,
  references: [
    'Protocole et implémentation USB SP-404MK2 : TuscanPL/SparkyMK2 (GPL-3.0-or-later) — voir NOTICE',
    'Roland SP-404MK2 — format de projet RFPD / RFWV : ConvertWithMoss, gsterlin/sp404mk2-tools, ciscoittech/sp404mk2-sample-agent',
    'Roland SP-404 OG — format RDAC / WVCINFO0 : analyse communautaire et dumps de cartes de test',
    'Roland SP-404SX / A — PAD_INFO.BIN : MatthewCallis/super-pads (MIT), Uttori data-tools',
    'Roland SP-303 — RDAC / SMPINFO0 : documentation et outils communautaires',
    'Bibliothèques : React, Vite, Tailwind CSS, lucide-react, JSZip, Electron',
  ],
  thanks: [
    'Merci aux testeurs bêta : Owae.ga (merci infiniment), Vinyl Sim Collective, 97Specials, Annawak, Flanders, Jesus Crise, Just Charly Brown, Mayaewk, Tohaj, Tsy et Zenover — pour leurs retours terrain, leurs cartes, leurs enregistrements et leur patience. Leurs remarques ont façonné cette app.',
    'Merci aux communautés qui ont documenté ces machines : SparkyMK2, super-pads, ConvertWithMoss et les forums SP-404.',
  ],
};

const ES: AboutContent = {
  overviewTitle: 'Qué hace',
  overviewText: `Un gestor de live set y librarian para SP-303, SP-404 (OG), SP-404SX / A, SP-404MK2 y SP-555.

Común a todos los módulos: preparar y organizar un set, ajustar cada parámetro de pad, convertir el audio al formato propietario de cada máquina, leer tarjetas reales y exportar a una carpeta de tarjeta, un ZIP o un archivo de proyecto.

Solo SP-404MK2: enlace LOCAL / LIVE por USB, editor y reproducción de patrones, y editor de pantallas.`,
  copyright: '© 2026 Sébastien Charpiot. Bajo licencia GNU GPL v3.0 o posterior.',
  licenseTitle: 'Licencia Pública General GNU v3.0 o posterior',
  licenseText: `SP Architect es software libre: puede redistribuirlo y/o modificarlo bajo los términos de la Licencia Pública General GNU publicada por la Free Software Foundation, ya sea la versión 3 de la licencia o (a su elección) cualquier versión posterior.

El código fuente está disponible en https://github.com/sound-sculpture/SP-Architect-App.

Este programa se distribuye con la esperanza de que sea útil, pero SIN NINGUNA GARANTÍA, ni siquiera la garantía implícita de COMERCIALIZACIÓN o ADAPTACIÓN A UN PROPÓSITO PARTICULAR. Consulte la Licencia Pública General GNU para más detalles.

Sigues siendo responsable de hacer copias de seguridad de tus proyectos y tarjetas antes de escribir nada.

Todo funciona en local. SP Architect no recopila datos, no envía nada a ningún servidor y no requiere cuenta.

Roland y Boss son marcas de sus respectivos propietarios. SP Architect no está afiliado ni respaldado por Roland o Boss.`,
  references: [
    'Protocolo e implementación USB SP-404MK2: TuscanPL/SparkyMK2 (GPL-3.0-or-later) — ver NOTICE',
    'Roland SP-404MK2 — formato de proyecto RFPD / RFWV: ConvertWithMoss, gsterlin/sp404mk2-tools, ciscoittech/sp404mk2-sample-agent',
    'Roland SP-404 OG — formato RDAC / WVCINFO0: análisis de la comunidad y volcados de tarjetas de prueba',
    'Roland SP-404SX / A — PAD_INFO.BIN: MatthewCallis/super-pads (MIT), Uttori data-tools',
    'Roland SP-303 — RDAC / SMPINFO0: documentación y herramientas de la comunidad',
    'Bibliotecas: React, Vite, Tailwind CSS, lucide-react, JSZip, Electron',
  ],
  thanks: [
    'Gracias a los beta testers: Owae.ga (gracias infinitas), Vinyl Sim Collective, 97Specials, Annawak, Flanders, Jesus Crise, Just Charly Brown, Mayaewk, Tohaj, Tsy y Zenover — por sus informes, tarjetas, grabaciones y paciencia. Sus comentarios dieron forma a esta app.',
    'Gracias a las comunidades que documentaron estas máquinas: SparkyMK2, super-pads, ConvertWithMoss y los foros SP-404.',
  ],
};

export function getAboutContent(language: Language): AboutContent {
  if (language === 'fr') return FR;
  if (language === 'es') return ES;
  return EN;
}
