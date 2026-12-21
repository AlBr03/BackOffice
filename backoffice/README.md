This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Beschikbaarheid per artikel

Voer `supabase/migrations/20261013120000_order_item_supplier_availability.sql` uit vóór uitrol. Deze migratie vereist de bestaande personalisatiemigratie en voegt een optionele datum `supplier_available_date` toe aan elke artikelregel. Medewerkers kunnen deze invullen bij aanmaken of bewerken; medewerkers en klanten zien de datum bij het artikel. Het betreft verwachte beschikbaarheid bij de leverancier, niet de aankomst bij de winkel. De bestaande orderbrede leverdatum en reminders blijven apart werken. Wijzigingen van alleen deze datum maken een printgoedkeuring niet ongeldig.

Controleer met `node --test tests/supplier-availability.test.mjs`. Test daarnaast op een testdatabase twee verschillende datums, aanpassen en leegmaken, dubbele artikelregels, ongeldige datums (rollback), winkeltoegang en behoud van printgoedkeuring bij een datumwijziging.

## Zescijferige ordernummers

Voer `supabase/migrations/20261002130000_six_digit_order_numbers.sql` uit voordat de bijgewerkte orderinvoer wordt uitgerold. De bestaande beveiligingsmigraties moeten al zijn uitgevoerd (schema `app_private`). Nieuwe orders krijgen centraal een nummer vanaf `100001`, zonder prefix. Bestaande nummers, interne UUIDs en trackinglinks blijven behouden. Ook oude browsertabs krijgen bij invoegen de nieuwe nummering.

De database reserveert bestaande zescijferige nummers en voorkomt dubbele nummers met een unieke index. De reeks loopt tot `999999`, wordt nooit hergebruikt en kan gaten bevatten na mislukte invoer. Plan een opvolgende nummeringsstrategie voordat deze reeks uitgeput raakt. Controleer na migratie op een testdatabase ook gelijktijdige invoer vanuit twee sessies; beide orders moeten verschillende zescijferige nummers krijgen.

## Personalisatie per artikel

Voer `supabase/migrations/20261002140000_order_item_personalisation.sql` uit voordat deze versie wordt uitgerold. Bestaande beveiligings-, orderveld- en drukvoorbeeldmigraties zijn vereist. De migratie voegt een optionele personalisatietabel per artikelregel toe, controleert aantallen en celwaarden in de database en biedt `replace_order_items` voor het atomair opslaan van ordergegevens en artikelen met de bestaande RLS-rechten.

Printdetails staan in orderinvoer, orderbewerking, orderdetails, het afdrukbare productieoverzicht en de klantgoedkeuring. Extra kolommen en hun waarden zijn ook zichtbaar voor de klant via diens trackinglink. Artikelwijzigingen en wijzigingen in gedeelde printinstructies maken eerdere goedkeuringen ongeldig. Goedkeuring gebruikt een revisiecontrole, zodat een verouderde klantpagina geen gewijzigde details kan goedkeuren.

Tests: `node --test tests/personalisation.test.mjs tests/business-settings.test.mjs tests/dropdown-settings.test.mjs`. Controleer na migratie op een testdatabase de aantallenvalidatie, RLS voor winkel/hoofdkantoor/printafdeling, rollback bij ongeldige artikelvervanging en een goedkeuring vanuit een verouderde klantpagina. De lokale tests gebruiken mocks; SQL en afdrukken moeten daarnaast in de doelomgeving worden gecontroleerd.

## Wachtwoord vergeten

Het inlogscherm verwijst naar `/forgot-password`. Supabase Auth verstuurt een herstellink, `/auth/recovery` wisselt de eenmalige code om voor een sessie en `/reset-password` laat de gebruiker een nieuw wachtwoord kiezen. Er is geen databasemigratie nodig.

Stel in Supabase **Authentication → URL Configuration** de juiste Site URL in en voeg `https://<app-domein>/auth/recovery` toe aan de toegestane Redirect URLs. Voeg voor lokaal testen ook `http://localhost:3000/auth/recovery` toe. Configureer de mailbezorging onder Supabase Auth; de bestaande Nodemailer/ordermailinstellingen sturen geen herstelmails.

De standaard herstelmail moet `{{ .ConfirmationURL }}` gebruiken. De PKCE-code vereist dat de link wordt geopend in dezelfde browser als de aanvraag. Voor links die ook in een andere browser werken, kan het Supabase **Reset Password**-template deze link gebruiken: `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery`. De callback ondersteunt beide varianten, met een vaste bestemming en een melding bij verlopen of gebruikte links.

Controleer de regels en callback met `node --test tests/password-recovery.test.mjs`. Test vervolgens in de doelomgeving een echte herstelmail, een verlopen/gebruikt exemplaar en inloggen met het nieuwe wachtwoord. De configuratie en mailbezorging zijn niet vanuit deze workspace gewijzigd.

## Aankomstmeldingen

Statuswijzigingen naar `at_location` of `logos_at_location` sturen geen algemene klantmail. Het ophaalbericht blijft actief wanneer de artikelen op locatie zijn en eventueel printwerk is afgerond. Andere klantstatusmails en de afrondingsmail blijven beschikbaar.

De status-API stuurt bij aankomst een interne mail naar medewerkers van de betrokken winkel, hoofdkantoor, bestelverantwoordelijken en beheerders; bij printorders ook naar de printafdeling. Adressen worden ontdubbeld. De nieuwe mailtemplate **Aankomst op locatie (intern)** is standaard ingeschakeld en afzonderlijk beheerbaar in de bedrijfsinstellingen. Er is geen migratie nodig. Interne mails gebruiken dezelfde ingestelde mailprovider als ordermails.

Controleer dit gedrag met `node --test tests/status-email-policy.test.mjs`. De tests controleren klantonderdrukking, behoud van de ophaalvoorwaarden, andere statuswijzigingen en interne ontvangers per winkel.

## Klantgesprekken per order

Stel `NEXT_PUBLIC_APP_URL` in op het openbare applicatiedomein en configureer de bestaande mailprovider. Deze basis-URL wordt gebruikt voor de tracking- en orderlinks in berichtmeldingen. Medewerkers die al persoonlijke notificatievoorkeuren hebben opgeslagen, kunnen **Klantgesprek** inschakelen onder **Mijn voorkeuren**.

Voer `supabase/migrations/20261002150000_order_conversations.sql` uit voordat deze versie wordt uitgerold. Er worden gesprekken, tekstberichten en leesmarkeringen toegevoegd. De tabellen en schrijffunctie zijn uitsluitend toegankelijk via het serveraccount; de API controleert bij elk verzoek de medewerkerssessie of de trackingtoken en beperkt toegang tot de bijbehorende order.

De klant kan een vraag stellen op de trackingpagina; medewerkers antwoorden op de orderdetailpagina. Gesprekken kunnen aan een team of toegankelijke medewerker worden toegewezen en hebben de status Open, Beantwoord of Gesloten. Een nieuw klantbericht heropent een gesloten gesprek. De standaardontvanger is de betrokken winkel; als er niemand beschikbaar is, wordt hoofdkantoor/beheer gebruikt. Een toegewezen medewerker krijgt voorrang op het team. Bij overdracht van een nog onbeantwoorde vraag wordt de nieuwe ontvanger geïnformeerd.

Mailtemplates **Nieuwe klantvraag (intern)** en **Antwoord op klantvraag (klant)** zijn afzonderlijk instelbaar. In-appmeldingen gebruiken **Klantgesprek** in de bedrijfs- en persoonlijke notificatievoorkeuren. E-mails bevatten een melding en een link, geen berichtinhoud. Zonder klantmailadres blijft het antwoord op de trackingpagina beschikbaar. Een mailfout maakt een opgeslagen bericht niet ongedaan.

Een gesloten paneel haalt één keer alleen metadata op. Berichten worden uitsluitend bij openen geladen, maximaal 50 per verzoek. Een geopend paneel controleert elke 30 seconden op nieuwe berichten, uitsluitend zolang de pagina zichtbaar is. Historie wordt op verzoek geladen. Er zijn geen WebSockets of bijlagen. Klanten kunnen maximaal 20 berichten per uur versturen met minimaal 15 seconden tussen twee berichten; herhaalde inzendingen gebruiken hetzelfde berichtnummer en maken geen dubbel bericht of dubbele mail.

Gedragstests: `node --test tests/order-conversation.test.mjs`. Controleer daarnaast in een testdatabase RLS/RPC-rechten, berichtenlimieten, idempotente gelijktijdige inzending, leesmarkeringen, toewijzing en heropening. Controleer in de browser verborgen-tab/gesloten-paneelverkeer en echte mailbezorging. De lokale API-tests gebruiken mocks; de migratie is niet automatisch uitgevoerd. Berichten blijven bewaard bij de order en worden bij orderverwijdering mee verwijderd.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

Dropdownbeheer vereist de migratie `supabase/migrations/20261002_add_dropdown_settings.sql`.
Voer deze uit via de bestaande Supabase-migratieworkflow of de SQL-editor, vóórdat de nieuwe instellingenpagina wordt gebruikt.
De migratie voegt centrale keuzelijsten en toegangsregels toe: iedereen kan de openbare labels lezen; alleen `admin` en `office` kunnen wijzigingen opslaan.
Zonder de migratie blijven de standaardopties beschikbaar en toont de instellingenpagina dat de database-inrichting ontbreekt.

Controleer keuzelijstvalidatie en API-toegang met `node --test tests/dropdown-settings.test.mjs`.

Bedrijfsinstellingen en persoonlijke voorkeuren vereisen daarna `supabase/migrations/20261002120000_add_business_settings.sql`.
Voer de dropdownmigratie **eerst** uit, gevolgd door deze migratie. Ze voegt centrale bedrijfsregels, gebruikersvoorkeuren, een beschermde wijzigingshistorie en databasevalidatie voor verplichte ordervelden toe.
Alleen `admin` en `office` beheren gedeelde instellingen en lezen de historie. Medewerkers beheren uitsluitend hun eigen voorkeuren. De publieke functie `public_business_details` deelt alleen bedrijfs- en winkelcontactgegevens; leveranciers en interne workflowregels worden niet publiek gedeeld.

Instellingen staan onder **Instellingen → Bedrijfsinstellingen**. Persoonlijke keuzes staan onder **Profielmenu → Mijn voorkeuren**. Herstel gebeurt als concept, met een voorbeeld vóór opslaan. Bestaande orderwaarden en de bestaande remindertermijnen blijven standaard behouden. Cron gebruikt bedrijfsinstellingen via het serveraccount, zonder een medewerkerssessie nodig te hebben. Mailvoorbeelden gebruiken de echte mailrendering met een afzonderlijke previewcontext die de mailtransportlaag niet aanroept.

Voer de gedragstests uit met `node --test tests/dropdown-settings.test.mjs tests/business-settings.test.mjs`, gevolgd door `npm run lint` en `npm run build`.
De tests gebruiken database- en mailmocks; controleer na het uitvoeren van de migraties ook de toegangsregels en verplichte ordervelden op een testdatabase.

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Order autocomplete

Before releasing the forms, run the complete
[suggestions migration](supabase/migrations/20261221120000_order_suggestions.sql)
once in the target project's Supabase SQL Editor as the database owner, after
the existing RLS and order-manager migrations. Test on staging first. The four
GIN indexes use pg_trgm and can block writes during creation, so schedule a
quiet period for a large orders table. No backfill or new secrets are needed.

The authenticated order_suggestions RPC searches orders allowed by both RLS
and app_private.can_select_order, across all statuses. It ranks prefixes first,
then distinct order count and latest order creation date, with an alphabetical
tie-break. A supplier default still comes from business settings. The separate
print supplier keeps its configured choices.

Run from the backoffice directory with Node 24. The optional integration checks
use temporary test packages and synthetic data. Install @electric-sql/pglite
0.6.3 and playwright in a separate directory with npm install --prefix, set
NODE_PATH to that directory's node_modules, and install Chromium via Playwright
or set CHROMIUM_PATH to an installed Chromium executable.

    node --test tests/order-suggestions.integration.mjs
    node --test tests/autocomplete.browser.mjs
    node --test tests/*.test.mjs

The browser test mocks the RPC. The database test runs the real migration and
repository permission functions in an isolated PostgreSQL instance.
