# Analyse de marché NEXTECH

Tableau HTML autonome de comparaison des prix NEXTECH avec les concurrents.

Le tableau comprend notamment :

- les sections Incontinence et Dispositifs médicaux ;
- les prix NEXTECH et les offres concurrentes identifiées ;
- les conditionnements et liens directs disponibles ;
- le calcul des marges, avec prix d'achat unitaire pour les dispositifs médicaux ;
- les filtres par marque, vendeur, présence d'une offre et statut de marge ;
- l'export Excel depuis le navigateur.

Ouvrir `public/index.html` ou utiliser le site Cloudflare Workers.

## Collaboration en temps réel

Le Worker Cloudflare fournit maintenant :

- un bouton × sur chaque sous-ligne d’analyse concurrentielle, sans supprimer le produit Nextech ;
- l’analyse serveur d’un lien concurrent (prix boîte, conditionnement, prix unitaire, titre, description et disponibilité) ;
- un stockage partagé dans un Durable Object Cloudflare ;
- une synchronisation WebSocket immédiate entre les navigateurs connectés ;
- un repli de synchronisation toutes les cinq secondes si la connexion temps réel est momentanément indisponible.

Les données impossibles à confirmer restent explicitement marquées « à vérifier » et ne sont pas utilisées comme prix fiable.
