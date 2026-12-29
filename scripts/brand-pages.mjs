// Nach dem Web-Build: eigene Startseite für die Kunden-Buchung (/termin), damit Browser-Tab und Link-Vorschau
// (Mail, WhatsApp) „Autowelt Prusseit“ zeigen statt „Verkäufer-Scoreboard“ (Dennis 07.12.).
// Die Datei ist eine Kopie von index.html mit anderem Titel und Vorschau-Angaben; die App darin ist dieselbe.
import { readFileSync, writeFileSync } from 'node:fs';

const dir = process.argv[2] ?? 'dist';
const html = readFileSync(`${dir}/index.html`, 'utf8');
const title = 'Terminbuchung · Autowelt Prusseit';
const desc = 'Buchen Sie hier Ihren Wunschtermin für die Übergabe Ihres neuen Fahrzeugs bei der Autowelt Prusseit.';
const meta = [
  `<meta name="description" content="${desc}" />`,
  `<meta property="og:site_name" content="Autowelt Prusseit" />`,
  `<meta property="og:title" content="${title}" />`,
  `<meta property="og:description" content="${desc}" />`,
  `<meta property="og:type" content="website" />`,
].join('\n    ');
const out = html
  .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>\n    ${meta}`)
  .replace(/<meta name="apple-mobile-web-app-title" content="[^"]*" \/>/, '<meta name="apple-mobile-web-app-title" content="Autowelt Prusseit" />')
  .replace(/<meta name="theme-color" content="[^"]*" \/>/, '<meta name="theme-color" content="#0b0c0f" />');
if (!out.includes(title)) throw new Error('Titel nicht ersetzt');
writeFileSync(`${dir}/termin.html`, out);
console.log(`${dir}/termin.html geschrieben`);

// Fernseher in der oberen Empfangshalle (/halle, Dennis 29.12.): Tab-Titel ohne „Verkäufer-Scoreboard“.
const halle = html
  .replace(/<title>[^<]*<\/title>/, '<title>Herzlich willkommen · Prusseit Group</title>')
  .replace(/<meta name="theme-color" content="[^"]*" \/>/, '<meta name="theme-color" content="#0b0c0f" />');
if (!halle.includes('Prusseit Group')) throw new Error('Titel /halle nicht ersetzt');
writeFileSync(`${dir}/halle.html`, halle);
console.log(`${dir}/halle.html geschrieben`);
