'use strict';
/**
 * Serveur local de développement : reproduit le déploiement Vercel
 * (fichiers statiques de public/ + fonction /api/room) avec un stockage en mémoire.
 *   npm start   ->  http://localhost:3000
 */
const path = require('path');
const os = require('os');
const express = require('express');
const apiHandler = require('./src/api');
const accountHandler = require('./src/account');
const adminHandler = require('./src/admin');
const amiHandler = require('./src/ami');
const quizHandler = require('./src/quiz');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');

const app = express();
app.disable('x-powered-by');
app.use(express.static(PUBLIC_DIR));
app.get('/r/:code', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));
app.all('/api/room', express.json({ limit: '32kb' }), (req, res) => apiHandler(req, res));
app.all('/api/account', express.json({ limit: '16kb' }), (req, res) => accountHandler(req, res));
app.all('/api/admin', express.json({ limit: '16kb' }), (req, res) => adminHandler(req, res));
app.get('/admin', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'admin.html')));
app.all('/api/ami', express.json({ limit: '128kb' }), (req, res) => amiHandler(req, res));
app.get(['/ami', '/ami/:id'], (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'ami.html')));
app.all('/api/quiz', express.json({ limit: '128kb' }), (req, res) => quizHandler(req, res));
app.get(['/quiz', '/quiz/:pin'], (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'quiz.html')));

/**
 * Adresses IPv4 du réseau local (recalculées à chaque appel : l'IP Wi-Fi peut changer).
 * La vraie carte Wi-Fi / Ethernet passe en premier, avant les cartes virtuelles (WSL, Hyper-V, Docker…) :
 * c'est la première adresse qui sert aux liens et QR codes d'invitation.
 */
function lanAddresses() {
  const out = [];
  for (const [name, nets] of Object.entries(os.networkInterfaces())) {
    for (const net of nets || []) {
      if (net.family !== 'IPv4' || net.internal || net.address.startsWith('169.254.')) continue;
      const real = /^(wi-?fi|wlan|wireless|ethernet|en\d|eth\d|wlp|enp)/i.test(name) && !/vEthernet/i.test(name);
      const virtual = /vEthernet|WSL|Hyper-V|docker|VirtualBox|VMware|vbox|virbr|veth|br-|VPN|VNET|TAP|TUN|ZeroTier|Tailscale|Hamachi/i.test(name);
      const dockerRange = /^172\.(1[6-9]|2\d|3[01])\./.test(net.address);
      out.push({ address: net.address, rank: (real ? 0 : virtual ? 3 : 1) + (dockerRange ? 1 : 0) });
    }
  }
  return out.sort((a, b) => a.rank - b.rank).map((x) => x.address);
}

// Page ouverte via "localhost" : le client demande l'adresse Wi-Fi pour que les liens
// d'invitation fonctionnent sur les téléphones. Réservé aux requêtes venant de cet ordinateur.
app.get('/api/lan', (req, res) => {
  const ip = req.socket.remoteAddress || '';
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip)) return res.status(404).end();
  res.json({ addresses: lanAddresses(), port: PORT });
});

const server = app.listen(PORT, () => {
  console.log(`\n  OneFOO (local) est lancé !`);
  console.log(`  -> Sur cet ordinateur : http://localhost:${PORT}`);
  for (const address of lanAddresses()) console.log(`  -> Sur votre téléphone (même Wi-Fi) : http://${address}:${PORT}`);
  console.log(`  (Si le téléphone n'y accède plus, l'adresse Wi-Fi a pu changer : redémarrez pour voir la nouvelle.)\n`);
});

module.exports = { app, server };
