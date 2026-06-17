Script **Google Apps Script** qui détecte automatiquement les réunions « fantômes » celles où une salle physique est réservée alors que **tous les participants sont en télétravail** et alerte l'organisateur par e-mail pour qu'il libère la salle.

> Projet personnel développé pour résoudre un problème concret de travail hybride : les salles bloquées inutilement les jours d'affluence au bureau.

---

## Le problème

En travail hybride, il arrive souvent qu'une salle de réunion soit réservée alors que, le jour venu, l'ensemble des participants est finalement en télétravail. Ces salles « fantômes » restent bloquées et indisponibles pour les collègues présents sur site.

Personne ne pense systématiquement à libérer la salle. Le processus est manuel, oublié, et génère de la frustration surtout les jours de forte présence.

**L'idée :** automatiser entièrement la détection et la notification, sans aucune intervention humaine.

---

## Comment ça marche

Chaque matin à 9h00, un déclencheur planifié exécute le script, qui :

1. **Récupère les réunions du jour** dans les calendriers des salles surveillées.
2. **Identifie les participants humains** (en excluant les ressources de type salle).
3. **Croise avec le statut de présence** : pour chaque participant, le script lit le calendrier et cherche un événement de télétravail couvrant le créneau de la réunion.
4. **Si 100 % des participants sont en télétravail**, la réunion est classée « fantôme » et un e-mail est envoyé à l'organisateur, avec un lien direct vers l'événement pour libérer la salle en un clic.

Aucune alerte n'est envoyée si au moins un participant est attendu sur site.

---

## Points techniques notables

Ce projet va au-delà d'un simple script : plusieurs choix d'implémentation visent la robustesse, la sécurité et le respect de la vie privée.

**Détection demi-journée à la minute près.** La détection du télétravail ne se contente pas des événements « journée entière » : elle gère aussi les événements horaires (matin / après-midi) via un test de chevauchement temporel précis. Une réunion l'après-midi ne sera pas faussement signalée par un télétravail du matin uniquement.

**Lecture des calendriers via l'API REST.** Le script utilise le service avancé Google Calendar (`Calendar.Events.list()`) plutôt que `CalendarApp`, car ce dernier ne lit pas les calendriers hors abonnement même avec les droits. L'API REST se base uniquement sur les permissions réelles.

**Sécurité anti-spoofing.** Les titres d'événements et adresses e-mail sont systématiquement nettoyés avant d'être insérés dans les e-mails (échappement HTML, suppression des caractères de contrôle, des caractères de direction bidirectionnelle et de la ponctuation d'injection). Un titre de réunion piégé ne peut pas usurper le contenu de l'alerte.

**Protection contre la divulgation d'informations.** Les organisateurs externes au domaine sont ignorés : aucune information interne n'est envoyée à une adresse extérieure.

**Respect de la vie privée (RGPD).** Les adresses e-mail des participants ne sont **jamais écrites en clair** dans les logs d'exécution : elles sont remplacées par un hash SHA-256 tronqué. Le traitement du statut de télétravail relevant de données personnelles, le projet documente la nécessité d'une base légale et d'une information des salariés.

**Défaut sécurisé.** Si le calendrier d'un participant ne peut pas être lu (permission manquante), il est marqué « inconnu » et **aucune alerte n'est envoyée** pour éviter tout faux positif.

**Anti-doublon et nettoyage.** Une même réunion ne déclenche pas deux alertes rapprochées (fenêtre configurable). Les clés d'historique obsolètes sont automatiquement purgées à chaque exécution.

---

## Stack technique

- **Google Apps Script** (runtime V8)
- **Google Calendar API** (service avancé)
- **MailApp** pour l'envoi des e-mails (version HTML + texte brut)
- **PropertiesService** pour la gestion de l'état anti-doublon

---

## Installation

### Prérequis

- Un compte administrateur Google Workspace avec délégation à l'échelle du domaine (pour lire les calendriers).
- Accès à [Google Apps Script](https://script.google.com).
- Les adresses e-mail des ressources « salle » (depuis la console d'administration Google Workspace).

### Étapes

1. Créer un nouveau projet sur [script.google.com](https://script.google.com) et y coller le contenu de `GhostRoomDetector.js`.
2. Ajouter le service avancé **Google Calendar API** (menu *Services +* dans la barre latérale). **Obligatoire** : le script utilise `Calendar.Events.list()`.
3. Renseigner le bloc `CONFIG` (voir ci-dessous).
4. Régler le fuseau horaire du projet sur `Europe/Paris` (Paramètres du projet).
5. Lancer `setupTrigger()` une fois pour planifier l'exécution quotidienne à 9h00.
6. Autoriser les permissions demandées à la première exécution.

### Configuration

Les valeurs sensibles sont à renseigner dans l'objet `CONFIG`. Elles ne sont **pas incluses** dans ce dépôt :

```js
const CONFIG = {
  ADMIN_EMAIL: "VOTRE_ADMIN@votre-domaine.com",   // compte admin qui exécute le script
  DOMAIN: "votre-domaine.com",                      // domaine de l'entreprise

  ROOM_CALENDARS: {
    // Renseigner ici les adresses des ressources « salle » :
    "Nom de la salle (Étage)": "ADRESSE_RESSOURCE@resource.calendar.google.com",
    // ...
  },

  // Mots-clés reconnus comme télétravail dans les titres d'événements
  REMOTE_KEYWORDS: ["télétravail", "remote", "wfh", "home", "work from home"],

  // ... autres réglages (fenêtre de scan, anti-doublon, comportement par défaut)
};
```

> ⚠️ Les adresses des salles, le compte administrateur et le domaine réels ont été retirés de ce dépôt public. Renseignez vos propres valeurs.

---

## Fonctions utilitaires

| Fonction | Rôle |
|----------|------|
| `checkGhostMeetings()` | Point d'entrée principal exécutable manuellement pour tester |
| `setupTrigger()` | Installe le déclencheur quotidien à 9h00 |
| `removeTrigger()` | Supprime tous les déclencheurs |
| `clearAlertHistory()` | Réinitialise l'état anti-doublon |
| `debugRoomAccess()` | Vérifie l'accès à tous les calendriers de salles |
| `debugMyRemoteStatus()` | Teste la détection de télétravail sur son propre compte |
| `debugSendTestEmail()` | Envoie un e-mail d'alerte de test à soi-même |

---

## Comportements clés

| Scénario | Résultat |
|----------|----------|
| Tous les participants en télétravail (journée) | ✉️ Alerte envoyée à l'organisateur |
| Tous en télétravail (demi-journée couvrant le créneau) | ✉️ Alerte envoyée |
| Au moins un participant sur site | ✅ Aucune alerte |
| Calendrier d'un participant illisible | ⚠️ Marqué « inconnu », aucune alerte (défaut sécurisé) |
| Organisateur externe au domaine | 🚫 Ignoré (pas de divulgation) |
| Même réunion déjà alertée récemment | 🔕 Doublon supprimé |

---

## Note RGPD

Le suivi du statut de télétravail constitue un traitement de données personnelles. Avant tout déploiement réel : s'assurer d'une base légale, d'une information des salariés, et idéalement d'une analyse d'impact (DPIA). La rétention des logs doit rester courte.

---

## Auteur

Samir El Kaddouri
