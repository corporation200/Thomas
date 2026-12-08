# THOMAS MOBILITY — site web

Site de vente de véhicules neufs et d'occasion, réalisé d'après la maquette `stitch_thomas_mobility_platform/`.

## Contenu

| Page | Adresse |
|---|---|
| Accueil | `/` |
| Catalogue avec filtres | `/vehicules` (ex. `/vehicules?cat=motos`, `/vehicules?groupe=deux-roues`) |
| Fiche véhicule | `/vehicules/<slug>` |
| À propos | `/a-propos` |
| Contact | `/contact` |
| Commande (4 étapes : infos, livraison, paiement, récapitulatif) | `/commander/<slug>` |
| Espace commande du client (discussion + échéancier) | `/commande/<lien privé>` |
| Récapitulatif imprimable / PDF | `/commande/<lien privé>/recapitulatif` |
| Mes commandes (commandes passées depuis l'appareil) | `/mes-commandes` |
| Mentions légales / Confidentialité / CGV | `/mentions-legales`, `/confidentialite`, `/cgv` |
| Espace administrateur | `/admin` |

Le site public est en **français et en anglais** (bouton FR/EN) et propose un **mode clair / sombre**. L'administration est en français.

### Commandes et paiement

Le client choisit sa formule :
- **Acompte avant livraison** : entre 10 et 30 % (réglable dans l'admin), solde à la livraison ;
- **Paiement échelonné** : acompte puis mensualités (jusqu'à 12, réglable) ;
- **Livraison avant paiement** : tout est réglé à la livraison, sous réserve d'acceptation.

Après validation du récapitulatif, il arrive sur son espace commande : discussion en direct avec le vendeur (texte, photos, vidéos, documents), suivi du statut et échéancier. **Aucun paiement en ligne n'est encaissé par le site** : les coordonnées bancaires sont données dans les « instructions de paiement » (admin → Contenu & réglages) ou dans la discussion, et le vendeur coche chaque échéance reçue.

### Administration

- **Véhicules** : le catalogue est vide au départ, tout s'ajoute depuis l'admin — infos générales, photos et vidéos (glisser-déposer, réordonnables, 250 Mo max. par fichier), caractéristiques libres (FR/EN), description et équipements FR/EN, statut (en ligne, brouillon, réservé, vendu), mise à la une.
- **Commandes** : liste avec messages non lus, discussion avec le client, envoi de photos/vidéos/documents, partage des médias du véhicule, téléchargement de tous les fichiers échangés, statut (le véhicule passe automatiquement en réservé / vendu), montant, formule et échéances payées, note interne.
- **Demandes**, **Catégories & avis**, **Contenu & réglages** (textes FR/EN, coordonnées, paiement, mentions légales, mot de passe).

## Lancer le site

Prérequis : Node.js 18 ou plus récent.

```bash
cd site
npm install
npm run build      # compile le CSS (à refaire après modification des pages)
npm start          # http://localhost:3000
```

Mot de passe administrateur par défaut : `admin` → **à changer immédiatement** (onglet « Contenu & réglages » de l'admin, ou variable `ADMIN_PASSWORD` dans `.env`).

## Données

- `data/seed.json` : données de départ (réglages, catégories ; aucun véhicule).
- `data/db.json` : base réelle, créée automatiquement au premier lancement. **À sauvegarder.**
- `public/uploads/` : photos et vidéos des véhicules et des catégories. **À sauvegarder.**
- `data/private-uploads/` : fichiers échangés dans les discussions (privés). **À sauvegarder.**

Pour repartir de zéro : arrêter le serveur, supprimer `data/db.json`, relancer.

## Sécurité

- **Mot de passe admin** : 10 caractères minimum avec lettres et chiffres. Après 5 erreurs, l'accès est bloqué 15 min, puis 30 min, 1 h… (24 h maximum). Chaque échec est noté dans le journal du serveur. En production, la connexion avec le mot de passe par défaut `admin` est refusée : définissez `ADMIN_PASSWORD`.
- **Sessions** : cookie protégé (HttpOnly, SameSite=Strict, Secure en HTTPS), valable 12 h. Changer le mot de passe ou cliquer sur « Déconnecter les autres appareils » ferme toutes les autres sessions.
- **Fichiers des discussions** (permis, pièces d'identité, factures…) : stockés hors du dossier public (`data/private-uploads/`). Seuls le client (avec son lien secret) et l'administrateur connecté peuvent les ouvrir. 300 Mo maximum de fichiers client par commande.
- **Contrôle des fichiers** : le contenu réel de chaque fichier est vérifié ; un fichier déguisé (ex. un script renommé en `.jpg`) est refusé.
- **Protections du navigateur** : politique de sécurité du contenu (CSP, seuls les scripts du site s'exécutent), interdiction d'affichage dans un cadre, HSTS en HTTPS, blocage des requêtes venant d'autres sites (CSRF).
- **Anti-abus** : limites de fréquence sur la connexion, les commandes, les messages et les formulaires. Derrière un proxy, mettez `TRUST_PROXY=1`, sinon laissez vide.
- Les pages de commande et d'administration ne sont jamais mises en cache ni indexées par les moteurs de recherche.

## Mise en ligne

N'importe quel hébergeur Node.js (VPS, Render, Railway, Hostinger Node, o2switch…). Il faut un disque persistant pour `data/` et `public/uploads/`.
Copiez `.env.example` en `.env` et renseignez au minimum `ADMIN_PASSWORD`, `NODE_ENV=production` et `SITE_URL` (et `TRUST_PROXY=1` derrière un proxy). Placez le site derrière HTTPS.

Si les variables `SMTP_*` sont renseignées, des e-mails sont envoyés : nouvelle demande, nouvelle commande, nouveau message client (au vendeur) et nouveau message du vendeur (au client). Renseignez `SITE_URL` (ex. `https://www.thomas-mobility.fr`) pour que les liens des e-mails soient corrects.

## À faire avant l'ouverture

- Ajouter les véhicules depuis l'admin.
- Renseigner les instructions de paiement (IBAN, moyens acceptés) en FR et EN.
- Ajouter des photos pour les catégories « Scooters » et « Véhicules utilitaires » (admin → Catégories & Avis).
- Renseigner téléphone, adresse, WhatsApp, réseaux sociaux et mentions légales (admin → Contenu & réglages).
- Les avis clients de la maquette sont des exemples non publiés : publiez uniquement de vrais avis.
- Faire relire les CGV par un professionnel.
