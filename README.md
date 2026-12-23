# OneFOO

Application web (responsive, pensée pour le téléphone) pour jouer en ligne **contre le système** ou **entre amis** via un code / un lien.

Premier jeu : **FOO!**, un jeu de cartes de couleurs (même couleur ou même valeur, +2, Joker +4, Passe, Inverse…).
On annonce « FOO! » quand il ne reste qu'une carte, sinon un adversaire peut vous attraper (+2 cartes).
Plusieurs cartes du même chiffre (couleurs différentes) se posent ensemble ; la dernière posée donne la couleur.
Les +2 et +4 se cumulent : face à un +2, on peut renvoyer un +2 (toute couleur) ou un +4 et la pénalité s'additionne
(+4, +6…) ; un +4 ne se renvoie qu'avec un +4. Celui qui ne peut pas renvoyer pioche le total et passe son tour.
Quand un joueur termine, les autres continuent pour les places suivantes (🥇 🥈 🥉…) jusqu'à ce qu'il n'en reste qu'un ;
s'il ne reste que des bots en jeu, la manche s'arrête et ils sont classés selon leurs cartes restantes.
Contre le système, seule la 1re place fait monter le système de niveau.

Deuxième jeu : **Morpion** (2 joueurs, ✕ contre ◯). Contre le système, la grille grandit avec le niveau :
3×3 (niveaux 1 à 4), 6×6 en alignant 4 (niveaux 5 à 8), 9×9 en alignant 5 (niveau 9 et plus). Le système
commet de moins en moins d'erreurs, repère les doubles menaces aux niveaux élevés et commence la partie aux niveaux 7-8 et 12+.
Entre amis, l'hôte choisit la grille et on alterne qui commence à chaque revanche. Un match nul ne change pas le niveau.

Autres jeux à 2 : **Aligne 4** (grille 7×6, les jetons tombent, aligner 4 ; « Puissance 4 » étant une marque déposée,
le jeu porte un autre nom), **Awalé** (règle abapa : semis, prises à 2-3 graines, interdit d'affamer, 25 graines pour gagner)
et **Dames** internationales 10×10 (prise obligatoire et majoritaire, dames volantes, promotion en fin de coup).
Contre le système, l'IA calcule de plus en plus de coups à l'avance à chaque niveau, et commence aux niveaux élevés.

Jeu de quiz : **Génie en herbe** — 4 000 questions réparties en 5 niveaux de 800 questions, 13 thèmes :
Sénégal (453), Afrique (320), Histoire, Géographie, Sciences & nature, Sport, Religions, Politique & institutions,
Lettres & langue, Arts-musique-cinéma, Technologie, Maths & logique et Psychotechnique (807), dont 220 questions sur image
(drapeaux, pays d'Afrique ou du monde, régions et villes du Sénégal sur une carte).
- **Contre le système** (son équipe de 1 à 3 bots ; à chaque victoire, questions plus dures et équipe plus forte),
  **entraînement seul** (niveau et thème au choix) ou **entre amis** : deux équipes (Lions / Baobabs) ou chacun pour soi,
  jusqu'à 8 joueurs, bots possibles dans chaque équipe.
- Une partie en 5 manches : échauffement (QCM, tout le monde en même temps), questions d'équipe (chaque équipe choisit un
  thème et **écrit** sa réponse ; erreur = rebond chez l'adversaire), cartes & drapeaux, sprint (le premier qui trouve),
  finale avec mise. Question de départage en cas d'égalité. Format rapide (≈ 6 min) ou complet (≈ 12 min).
- Les questions s'affichent et sont lues à voix haute ; la bonne réponse s'affiche par écrit. Réponse écrite = double
  des points d'un QCM ; on peut demander les 4 propositions (moitié des points). Accents, majuscules, articles et petites
  fautes de frappe sont tolérés (comparaison mot à mot, chiffres et chiffres romains exacts).
- **Micro par équipe** : pendant une question (et le choix du thème, la mise), chaque téléphone coupe la voix de
  l'autre équipe ; entre les questions, tout le monde s'entend.
- Les questions déjà posées ne reviennent pas tout de suite (mémoire du téléphone en solo, du salon entre amis).

Quiz en direct : **Quiz Éclair** (page `/quiz`) — un animateur lance un quiz, chacun le rejoint sur son téléphone avec
un code à 6 chiffres et répond le plus vite possible (voir la section « Quiz Éclair » plus bas).

## Fonctionnalités

- **Contre le système** : à chaque victoire, le système monte d'un niveau (Débutant → Apprenti → Joueur → Confirmé → Expert → Maître → Légende).
  Plus le niveau est haut, plus il y a d'adversaires IA (1 → 3), plus ils jouent finement et plus ils vous attrapent si vous oubliez FOO!.
  Ce mode tourne entièrement dans le navigateur : instantané, et la partie reprend après un rechargement de page.
  Le niveau et les statistiques sont enregistrés sur l'appareil (pas de compte nécessaire).
- **Compte facultatif et classements** : on peut jouer de façon anonyme, sans rien renseigner. Pour apparaître dans les
  classements, on crée un compte avec pseudo, **pays** (liste déroulante, Sénégal en premier), **numéro de téléphone**
  (sans SMS de confirmation), **sexe** et mot de passe. Ensuite, on se reconnecte avec son numéro et son mot de passe ;
  l'appareil reste connecté (session de 400 jours, prolongée à chaque visite).
  - Classement **OneFOO** (meilleur joueur, tous jeux confondus) et un classement **par jeu**, filtrables par pays.
  - Points : contre le système, victoire = 10 + 2 × niveau, nul = 3 + niveau / 2 ; entre amis, victoire = 15 (+5 par
    adversaire en plus), nul = 5, participation = 2.
  - Le numéro et le sexe ne sont jamais affichés publiquement (classements : pseudo, avatar, drapeau du pays).
  - Le niveau du système suit le compte d'un appareil à l'autre.
- **Espace admin** (`/admin`, e-mail + mot de passe) : joueurs inscrits, actifs, parties par jeu (avec compte et anonymes),
  pays, répartition par sexe, activité des 14 derniers jours, meilleurs joueurs, liste des joueurs avec recherche,
  export CSV et mot de passe provisoire pour un joueur qui a oublié le sien.
- **Le système est taquin** : les bots chambrent le joueur (« Je vais pas te ménager aujourd'hui ! », « T'as pas pris de
  déjeuner aujourd'hui ou quoi ? », « Je te gagne ! On rejoue ? »…) dans une bulle, et à voix haute grâce à la synthèse
  vocale du téléphone (une voix par bot). Les répliques dépendent de la partie (début, +2 / +4, pioche, FOO!, attrape,
  lenteur, victoire, défaite) et sont espacées pour rester naturelles. Le bouton 🔊 coupe tout le son.
- **Entre amis** : créez un salon, partagez le **code à 5 caractères**, le **lien** (`/r/CODE`) ou envoyez-le par **WhatsApp**.
  2 à 6 joueurs, bots optionnels, 30 s par tour, revanche, score du salon, réactions emoji.
  Un joueur qui quitte en cours de manche est remplacé par un bot.
- **Micro entre amis** (🎙️) : la voix passe par le relais Cloudflare Realtime (ou directement de téléphone à
  téléphone s'il n'est pas configuré). L'avatar de celui qui parle s'allume en vert. Le bouton 🔊 coupe le jeu et
  les voix du système, pas celles des amis.
- **Main lisible** : ⤢ étale les cartes sur plusieurs lignes, 🎨 / 🔢 les trie par couleur ou par chiffre.
- Installable sur l'écran d'accueil du téléphone (manifeste web).

## Architecture (compatible Vercel)

```
public/                    site statique (HTML/CSS/JS, sans étape de build)
public/js/core/rooms-core.js  socle commun des salons (joueurs, présence, bots, micro, répliques)  } partagés
public/js/foo/engine.js    FOO! : règles                                                       } navigateur
public/js/foo/bot.js       FOO! : IA du système et niveaux                                     } + serveur
public/js/foo/rooms.js     FOO! : salons                                                       }
public/js/core/duel-rooms.js  modèle commun des jeux à 2 + recherche alpha-bêta pour les IA   }
public/js/morpion/engine.js  Morpion : règles et IA (minimax en 3×3, heuristique sinon)        }
public/js/morpion/rooms.js   Morpion : salons                                                  }
public/js/aligne4|awale|dames/engine.js, rooms.js  autres jeux à 2 (règles + IA, salons)      }
public/js/<jeu>/ui.js      affichage de chaque jeu à 2 (plateau, textes, règles), côté navigateur
public/js/genie/            Génie en herbe : moteur (manches, réponses écrites), banque, salons, affichage
public/data/genie/          les 4 000 questions (5 fichiers JSON) et les cartes SVG
tools/genie/                sources texte des questions, générateur psychotechnique, contrôle, cartes
public/js/core/qr.js       QR codes d'invitation, générés sur le téléphone (aucun service extérieur)
public/js/core/countries.js  pays, indicatifs et validation des numéros (partagé navigateur + serveur)
public/admin.html, js/admin.js  espace admin
api/room.js                fonction Vercel /api/room (mode entre amis)
api/account.js, admin.js   fonctions Vercel /api/account (comptes, classements) et /api/admin
src/api.js                 API : créer / rejoindre / jouer / rafraîchir
src/account.js             comptes, sessions, points, classements (Redis : ensembles triés)
src/admin.js               statistiques et liste des joueurs pour l'admin
src/ami.js, ami-mails.js   Ami invisible : événements, codes e-mail, tirage, indices, révélation (route /api/ami)
src/quiz.js, quiz-mails.js Quiz Éclair : quiz personnels, parties en direct, défis, e-mails (route /api/quiz)
src/sfu.js                 micro : sessions Cloudflare Realtime (partagé par les salons et le quiz)
public/quiz.html, js/quiz/  page /quiz (accueil, éditeur, partie) ; shared.js (règles), sound.js (musique, effets, voix), voice.js (micro)
src/mail.js                envoi des e-mails (Brevo ou Resend ; boîte de test en local)
public/ami.html, js/ami.js page /ami (organisateur et participants)
src/games.js               registre des jeux (type de salon -> logique du jeu)
src/store.js               stockage : Upstash Redis (Vercel) ou mémoire (local)
local-server.js            serveur de développement local (reproduit Vercel)
tests/                     tests automatisés
```

- **Entre amis**, chaque téléphone rafraîchit le salon toutes les ~1,2 s (`GET /api/room`) et envoie ses coups (`POST /api/room`).
  Les coups des bots et le minuteur de 30 s avancent à chaque rafraîchissement : aucun processus permanent n'est nécessaire.
- Les écritures en base sont atomiques (compare-and-set) : deux joueurs qui agissent en même temps ne s'écrasent pas.
- Chaque appareil garde une clé secrète ; l'identifiant visible des autres en est dérivé. Personne ne peut jouer à la place d'un autre.
- Le serveur est l'unique arbitre en mode amis : les mains adverses ne sont jamais envoyées au navigateur.

**QR code d'invitation** : dans le salon de chaque jeu entre amis et dans Quiz Éclair (salle d'attente, défi, et
pendant la partie via le bouton 📷 du haut), un QR code mène directement à la partie ; touchez-le pour l'afficher en
grand. Il est calculé dans le navigateur : le lien n'est envoyé à aucun service. En local (`localhost`), il vise
l'adresse Wi-Fi de l'ordinateur pour que les téléphones du même réseau puissent l'ouvrir.

## Lancer en local

Prérequis : Node.js 18 ou plus récent.

```bash
npm install
npm start
```

Ouvrez http://localhost:3000. Pour tester sur votre téléphone, connectez-le au même Wi-Fi et ouvrez l'adresse
`http://192.168.x.x:3000` affichée dans le terminal au démarrage. En local, les salons sont gardés en mémoire.

Tests : `npm test` (moteur de jeu, salons, API HTTP de bout en bout, comptes et classements, admin, adaptateur Redis).

## Déployer sur Vercel

1. Importez le dépôt GitHub dans Vercel (*Add New → Project*). Aucun réglage à changer : `vercel.json` s'en occupe.
2. Pour le mode **entre amis**, ajoutez une base Redis gratuite : dans le projet Vercel, onglet **Storage → Create Database →
   Upstash (Redis)**, offre gratuite, puis connectez-la au projet. Les variables `KV_REST_API_URL` et `KV_REST_API_TOKEN`
   sont ajoutées automatiquement.
3. Redéployez (onglet *Deployments → Redeploy*) pour que les variables soient prises en compte.

Sans base Redis, le mode contre le système fonctionne déjà ; le mode entre amis affiche un message explicatif.

### Espace admin

Deux variables d'environnement dans Vercel (le mot de passe en clair n'est jamais stocké, ni dans le code ni sur Vercel) :

```
ADMIN_EMAIL=adresse@exemple.sn
ADMIN_PASSWORD_HASH=scrypt$...   # empreinte du mot de passe, à calculer avec :
# node -e "console.log(require('./src/account').hashPassword(process.argv[1]))" 'MotDePasse'
```

Pour changer le mot de passe admin : recalculez l'empreinte, remplacez `ADMIN_PASSWORD_HASH` dans Vercel, puis redéployez.

### Micro sur réseau mobile (optionnel)

**Recommandé : relais Cloudflare Realtime (SFU).** Chaque téléphone se connecte au serveur Cloudflare le plus proche,
y publie sa voix et reçoit celle des autres : ça marche sur tous les réseaux (4G comprise) et chacun n'envoie sa voix
qu'une fois. Créez une application dans dash.cloudflare.com > Realtime > SFU, puis dans Vercel :

```
CF_REALTIME_APP_ID=...      # identifiant de l'application
CF_REALTIME_APP_TOKEN=...   # jeton secret (reste sur le serveur, jamais envoyé aux téléphones)
```

Le serveur garde la session de chaque joueur et ne laisse recevoir que les voix des joueurs du même salon.
Tarif Cloudflare : 1 000 Go gratuits par mois, puis 0,05 $ le Go ; une voix consomme environ 20 Mo par heure et par auditeur.

**Sans ces variables**, le micro relie les téléphones directement (STUN). Cela marche dès qu'un des deux est sur un
Wi-Fi « ouvert », mais **entre deux téléphones en données mobiles** la liaison directe échoue souvent ; un relais TURN
peut alors aider :

```
# Cloudflare Realtime TURN — dash.cloudflare.com > Realtime > TURN : créer une clé
CF_TURN_KEY_ID=...        # identifiant de la clé TURN
CF_TURN_API_TOKEN=...     # jeton d'API de la clé (reste sur le serveur)

# ou Metered / Open Relay — l'adresse complète avec la clé d'API
METERED_TURN_URL=https://<app>.metered.live/api/v1/turn/credentials?apiKey=...

# ou un serveur TURN fixe
TURN_URLS=turn:exemple.relay.com:80,turn:exemple.relay.com:443?transport=tcp
TURN_USERNAME=...
TURN_CREDENTIAL=...
```

Avec Cloudflare, le serveur génère des identifiants valables 24 h (gardés 12 h en cache) ; la clé n'est jamais envoyée
aux téléphones. Une voix relayée consomme environ 20 Mo par heure et par personne écoutée.

Ordre de grandeur des quotas gratuits : une partie de 10 min à 4 humains représente environ 2 000 requêtes à Redis
et autant d'appels de fonction. L'offre gratuite d'Upstash et l'offre Hobby de Vercel suffisent donc pour quelques centaines
de parties par mois.

## Limites actuelles (version simple)

- Sans compte, le niveau du système est stocké dans le navigateur : changer de téléphone ou vider les données le remet à 1.
- Les parties contre le système se jouent dans le navigateur, qui envoie le résultat : un tricheur averti pourrait
  envoyer de fausses victoires (limité à une partie toutes les 5 s, le niveau retenu est celui du serveur). Les parties
  entre amis, arbitrées par le serveur, sont fiables.
- Pas de vérification par SMS : rien n'empêche quelqu'un d'utiliser le numéro d'un autre s'il est encore libre.
- Entre amis, les actions des autres joueurs apparaissent avec ~1 s de décalage (rafraîchissement régulier, pas de temps réel pur).
- La voix du système dépend des voix françaises installées sur le téléphone (plus naturelle sur les téléphones récents).
- Le micro nécessite https (fonctionne sur le site en ligne, pas via `http://192.168.x.x` en local).
- Tous les joueurs d'un salon doivent avoir la même version de la page (rechargée après une mise à jour) pour s'entendre.
- Un salon inactif est supprimé de la base au bout de 2 h.

## Quiz Éclair

Page `/quiz` (aussi accessible depuis l'accueil : tuile, bouton du haut, ou en tapant le code à 6 chiffres).
- **Quiz prêts à jouer** tirés des 4 000 questions du Génie en herbe (culture générale, logique, Sénégal, Afrique, cartes
  et drapeaux, et chaque thème), au niveau choisi (ou progressif), 5 à 20 questions, la dernière compte double.
- **Mes quiz** : éditeur (choix multiples avec une ou plusieurs bonnes réponses, vrai ou faux, réponse à écrire avec
  orthographes acceptées, image, temps de 5 à 120 s, points normaux, doubles ou sans points), import de questions du
  Génie en herbe, brouillon gardé sur le téléphone. Un lien reçu par e-mail permet de le retrouver sur un autre appareil.
- **En direct** : l'animateur affiche le code (grand écran ou téléphone), les joueurs rejoignent sans compte. Points selon
  la rapidité (1 000 à 500, ×2 pour une question double) et bonus de série ; révélation avec la répartition des réponses,
  classement avec les remontées, podium et trophées, résultats en tableur. Enchaînement manuel ou automatique,
  l'animateur peut aussi jouer, retirer un joueur, et les joueurs envoient des réactions.
- **Défi** : chacun joue quand il veut jusqu'à la date limite (1 h à 7 jours), chronométré par le serveur, classement en
  direct ; **Seul** : on s'entraîne puis on défie ses amis sur le même quiz (24 h).
- **Audio** : musique d'ambiance originale et compte à rebours, effets sonores, questions lues à voix haute, micro de
  l'animateur (toujours disponible) et micros des joueurs si l'animateur les ouvre (6 à la fois, coupés pendant les
  questions). Chaque téléphone règle ses sons avec la barre du haut.
- **E-mails** (même service que l'Ami invisible, expéditeur « OneFOO · Quiz Éclair ») : lien du quiz, défi lancé,
  compte rendu à l'animateur (classement, réussite par question), classement final aux joueurs du défi qui le demandent.
  Les adresses ne sont jamais montrées aux autres joueurs.
- Tenue de charge sans serveur permanent : l'état public d'une partie est mis en cache 1 s par le CDN de Vercel
  (une seule lecture Redis par seconde quel que soit le nombre de joueurs), chaque réponse est une écriture courte.
  150 joueurs en direct, 500 par défi. Une tâche planifiée (une fois par jour) clôt les défis échus et envoie les
  comptes rendus ; ils partent aussi dès que quelqu'un ouvre le défi après la date limite. Facultatif : `CRON_SECRET`
  dans Vercel pour protéger cette tâche.

## Ami invisible (entreprises)

Page `/ami` : un organisateur crée l'Ami invisible de son entreprise (nom, jour J, budget minimum et maximum, message
d'invitation), confirme son adresse avec un code reçu par e-mail, puis inscrit ses collègues (prénom, nom, e-mail,
service — un par un ou en collant une liste depuis un tableur).
- Chaque collègue reçoit une invitation avec un **code à 6 chiffres** : il confirme que c'est bien lui, note ses envies,
  ce qu'il n'aime pas et 3 indices sur lui-même. Une nouvelle connexion (autre téléphone) se fait aussi par code e-mail.
- **Tirage** (au moins 3 confirmés) : un seul grand cercle, personne ne se tire et deux personnes ne se tirent jamais
  l'une l'autre. Chacun reçoit par e-mail le nom de son protégé ; l'organisateur ne voit pas les paires.
- Jusqu'au jour J : **petits mots anonymes** (et réponses) dans l'espace de chacun, avec un e-mail de notification au plus
  toutes les 3 h ; **jeu du détective** : chaque bonne réponse à une question du Génie en herbe de niveau 5 (45 s,
  4 propositions) débloque un indice sur son propre ami invisible (les siens, puis des indices automatiques : nombre de
  lettres du prénom, service, initiales). Mauvaise réponse : nouvelle question 15 min plus tard. 3 essais pour le
  démasquer : 100 points, −10 par indice, −25 par mauvais essai.
- **Jour J** : l'organisateur révèle ; chacun reçoit un e-mail, les paires et le classement s'affichent ; les amis restés
  invisibles gagnent un bonus de discrétion (+30).

### Envoi des e-mails

Sans fournisseur d'e-mails, l'Ami invisible ne peut pas fonctionner en ligne (les codes ne partiraient pas).

**Le plus simple : une adresse Gmail** (environ 500 destinataires par jour ; les e-mails partent de cette adresse).
1. Compte Google → *Sécurité* → activez la **validation en deux étapes**.
2. Ouvrez myaccount.google.com/apppasswords, créez un mot de passe d'application nommé « OneFOO » : Google affiche
   16 lettres (ce n'est pas votre mot de passe Gmail, et vous pouvez le révoquer à tout moment).
3. Dans Vercel (*Settings → Environment Variables*), ajoutez puis redéployez :

```
GMAIL_USER=votre.adresse@gmail.com
GMAIL_APP_PASSWORD=abcdefghijklmnop        # les 16 lettres (secret : seulement dans Vercel)
MAIL_FROM_NAME=OneFOO · Ami invisible      # facultatif
```

Une messagerie d'entreprise fonctionne aussi : `SMTP_HOST`, `SMTP_PORT` (465 par défaut), `SMTP_USER`, `SMTP_PASS`.

**Autre possibilité, Brevo** (gratuit jusqu'à 300 e-mails par jour) :
1. Créez un compte sur brevo.com, puis *Expéditeurs, domaines et IP dédiées → Expéditeurs → Ajouter un expéditeur* :
   l'adresse qui enverra les e-mails (Brevo y envoie un lien de validation).
2. *SMTP & API → Clés API → Générer une clé*.
3. Dans Vercel (*Settings → Environment Variables*), ajoutez puis redéployez :

```
BREVO_API_KEY=xkeysib-...          # la clé API (secrète)
MAIL_FROM_EMAIL=adresse@validee.sn  # l'expéditeur validé dans Brevo
MAIL_FROM_NAME=OneFOO · Ami invisible   # facultatif
```

Alternative avec un nom de domaine : `RESEND_API_KEY` (Resend) + `MAIL_FROM_EMAIL` sur ce domaine. En local, sans clé,
les e-mails sont gardés dans une boîte de test : `GET /api/ami?outbox=1`.

## Questions du Génie en herbe

Les questions sont dans des fichiers texte faciles à modifier : `tools/genie/questions/<thème>.txt`
(`sn` Sénégal, `af` Afrique, `hi`, `ge`, `sc`, `sp`, `re`, `po`, `li`, `ar`, `te`, `ma`, `ps`). Une ligne = une question :

```
niveau|question|bonne réponse;autre orthographe acceptée|mauvaise 1|mauvaise 2|mauvaise 3|@image (facultatif)
2|Quelle ville est la capitale régionale du Saloum ?|Kaolack|Fatick|Kaffrine|Diourbel
1|À quel pays appartient ce drapeau ?|Sénégal|Mali|Guinée|Cameroun|@drapeau:SN
3|Quelle région est en surbrillance sur la carte ?|Kédougou|Tambacounda|Kolda|Matam|@carte:sn:kedougou
```

`~` devant la question = QCM seulement. Images : `@drapeau:XX`, `@carte:af:XX`, `@carte:monde:XX`, `@carte:sn:<région>`,
`@ville:<ville du Sénégal>`. Après modification : `npm run genie` (recalcule les questions psychotechniques pour garder
800 questions par niveau, vérifie tout — doublons, mauvaises réponses qui passeraient pour bonnes — puis écrit
`public/data/genie/niveau-1.json` … `niveau-5.json`). Les questions psychotechniques sont générées par
`tools/genie/psycho.js` (réponses calculées, donc exactes) : ne modifiez pas `ps.txt` à la main.

Cartes : Natural Earth (domaine public) ; régions du Sénégal : geoBoundaries, Gouvernement du Sénégal / OCHA (CC BY 3.0 IGO),
converties en SVG par `tools/genie/cartes.js`.

## Ajouter un jeu

Pour un jeu à 2 joueurs au tour par tour :
1. `public/js/<jeu>/engine.js` : la classe de partie (`play`, `legalMoves`, `viewFor`…) et l'IA (`profile`, `chooseMove`,
   en s'appuyant sur `DuelRooms.searchBest` pour l'alpha-bêta).
2. `public/js/<jeu>/rooms.js` : quelques lignes avec `DuelRooms.create({...})` et les répliques du système.
3. `public/js/<jeu>/ui.js` : l'affichage du plateau, les textes et les règles (`window.OneFOOGames[<jeu>]`).
4. Ajoutez-le à `src/games.js`, aux scripts de `public/index.html`, à `ROOMS` dans `public/js/app.js`, et sa tuile sur l'accueil.
