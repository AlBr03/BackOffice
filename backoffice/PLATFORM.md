# Intertex beheer en naleveringen

Deze handleiding geldt voor feature/multi-tenant-intertex. Backoffice-demo is inmiddels aangewezen als staging. Controleer vóór elke uitrol project, database, Auth, Storage, omgevingsvariabelen en geplande taken opnieuw. Een push kan de demo automatisch bijwerken. Gebruik geen productiegegevens of productiesleutels. De bestaande winkelapp op main heeft een ander schema.

## Database en eerste beheerder

1. Controleer de projectreferentie van de geïsoleerde Supabase-omgeving en maak een herstelpunt. Controleer de migratiehistorie en eventuele eigen triggers op auth.users. Een nieuwe Auth-gebruiker mag niet automatisch een partnerprofiel krijgen.
2. Vereist zijn het bestaande winkelschema met de tenant- en delivery-migraties van 20261221. Pas op die basis alleen 20261223090000_tenant_backorders.sql en daarna 20261223100000_platform.sql toe. Vergelijk bij afwijkingen eerst de schema's. De losse migraties voor naleveringen op main en de lokale testfixture horen hier niet thuis. Controleer de RLS-instellingen en vernieuw de PostgREST-schemacache indien nodig.
3. Maak via Supabase Authentication een apart, bevestigd beheeraccount met een uniek wachtwoord. Verifieer de identiteit van de eigenaar, beveilig het account met MFA waar beschikbaar en kopieer de gebruikers-UUID. De applicatie dwingt zelf geen tweede factor af.
4. Vervang de UUID hieronder en voer dit eenmalig uit in de SQL-editor van datzelfde geïsoleerde project. Controleer dat precies één rij terugkomt. Bij nul rijen eerst bevestiging, rol en profiel onderzoeken.

```sql
begin;
with granted as (
  insert into public.platform_admins(user_id)
  select u.id from auth.users u
  where u.id = '<BEVESTIGDE-UUID>'::uuid
    and u.email_confirmed_at is not null
    and not exists (select from public.partner_memberships m where m.user_id=u.id)
    and not exists (select from public.profiles p where p.id=u.id)
  returning user_id
)
insert into public.platform_audit(actor,action,metadata)
select null,'bootstrap',jsonb_build_object('target',user_id) from granted
returning metadata;
commit;
```

Houd de uitvoerende beheerder bij in het wijzigingslog. Intrekken kan via platform_admins.active=false en het beëindigen van de Auth-sessies. Gebruik voor partnerbeheer een afzonderlijk account.

## Omgeving en uitrol

- Lokaal werken admin.localhost:3000/platform en <slug>.localhost:3000 met NEXT_PUBLIC_INTERTEX_ROOT=localhost en npm run dev. Gebruik een schone werkmap. Zet NEXT_PUBLIC_SUPABASE_URL en INTERTEX_STAGING_URL op dezelfde geïsoleerde URL en NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY op de bijbehorende publieke sleutel. Zet INTERTEX_STAGING_SERVICE_KEY en SUPABASE_SERVICE_ROLE_KEY lokaal op dezelfde geheime stagingsleutel. Houd INTERTEX_AUTH_MAIL, INTERTEX_LIVE_MAIL en ENABLE_PUBLIC_REGISTRATION op false.
- De bestaande demo gebruikt Vercel-project backoffice-demo, branch feature/multi-tenant-intertex en Vercel-scope Production voor de demo. Controleer project-ID en projectref tegen lib/tenant-host.ts. Beide URL-variabelen moeten https://xfivejkyjyqxsdzaygxt.supabase.co zijn. Gebruik de bijbehorende publieke en aparte geheime stagingsleutel. Laat INTERTEX_PRODUCTION_APPROVED uit en de drie bovenstaande schakelaars op false. NEXT_PUBLIC_INTERTEX_ROOT=intertex.nl. Verander de productiebranch van de winkelapp niet.
- Voor extra hosts is vooraf toestemming voor de domeinen nodig. Controleer bestaande DNS-records, expliciete hosts en certificaten. Koppel alleen de goedgekeurde hostnamen aan de bedoelde omgeving. Gebruik de DNS-waarden die Vercel voor dat project opgeeft. Controleer HTTPS en projecttoewijzing. Vermijd een wildcard naar staging op het live hoofddomein. Laat intertex.nl, www en bestaande aliassen staan. Voor later automatisch routeren van nieuwe partners kan een goedgekeurde wildcard met geldig certificaat op de definitieve omgeving worden ingericht.
- Voor admin.intertex.nl en extra goedgekeurde testhosts op de demo is NEXT_PUBLIC_INTERTEX_STAGING_DOMAINS=true vereist tijdens de build. Zonder deze instelling blijven alleen demo.intertex.nl en de bestaande testpartner-alias beschikbaar. Gewone Preview met intertex-preview.invalid heeft slechts twee testhosts. Controleer de branch, bouw na migratie opnieuw en test eerst de toegang met en zonder beheerdersrol. Bij problemen toegang sluiten en de laatst compatibele build herstellen. Controleer herstel van de database apart.
- Configureer in Supabase Auth per goedgekeurde host de exacte redirect-URL https://<host>/auth/recovery. Beperk ook de Site URL tot de juiste omgeving. Gebruik voor de speciale uitnodigingsflow in de Magic Link- en bevestigingssjablonen de link `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=email`. Gebruik type=recovery voor wachtwoordherstel. Controleer andere gebruikersstromen voordat gedeelde sjablonen wijzigen. Test verlopen en hergebruikte links. De demo blokkeert verzending. Test echte Auth-integratie apart met afgeschermde testmail en een goedgekeurde configuratie.
- Voor Resend moet de domeineigenaar het verzenddomein autoriseren en de gevraagde DNS-records plaatsen. Stel RESEND_DOMAIN_KEY server-side in voor domeincontrole en RESEND_API_KEY voor verzending. Bij centrale afzender zijn INTERTEX_FROM en INTERTEX_DOMAIN_ID nodig. Controle bij opslaan kan al contact met Resend vereisen. Houd sleutels buiten de browser. Richt de worker met CRON_SECRET alleen in een goedgekeurde verzendomgeving in. Een testbericht gaat uitsluitend naar de ingelogde platformbeheerder. Een mock bevestigt geen aflevering.

## Handmatige acceptatietest

1. Log op de beheerhost in en open /platform. Controleer dat een partnerbeheerder daar geen toegang krijgt en dat de platformbeheerder geen winkelrechten heeft.
2. Maak Atlas aan met contact, huisstijl, winkel, vrije slug atlas en een uniek synthetisch beheeradres. Controleer inactieve status, uitgeschakelde verzending en beheeraccount. Probeer dezelfde slug en admin opnieuw. Beide moeten worden geweigerd.
3. Controleer de host en TLS buiten de app en bevestig het domein daarna in het beheerscherm. Configureer afzender en ontvangers indien beschikbaar. Activeer Atlas. Verstuur alleen in een daarvoor goedgekeurde omgeving de uitnodiging en stel via de link het wachtwoord in. Zonder mail kan een apart bevestigd, ongekoppeld Auth-testaccount via UUID worden gekoppeld.
4. Maak in Atlas een bestelling met twee regels. Zet van vijf stuks er drie in nalevering. Controleer dashboard, detail, bewerken en openbare status. Controleer dat interne notities privé blijven. Test als printverantwoordelijke aanmaken, wijzigen, verwijderen en deelontvangst van één stuk. Verwacht twee openstaande stuks. Controleer dat afronding en afhaalmail geblokkeerd zijn tot alles binnen is.
5. Herhaal met een tweede partner in een apart browserprofiel. Probeer met de tweede gebruiker de eerste order-ID te lezen en te wijzigen en het openbare token op de verkeerde host te openen. Controleer dat niets uitlekt of verandert.
6. Deactiveer Atlas. Controleer ook een al geopende sessie, ordermutaties en toegang via links. Heractiveer en controleer historie, rollen, resterende aantallen en auditregels. Controleer de wachtrij vóór hervatting van verzending.
7. Wijzig een subdomein alleen bij inactieve partner. De oude naam blijft gereserveerd, zonder automatische doorverwijzing. Controleer bestaande klantlinks, Auth-redirects en certificaten vóór een naamswijziging.

## Lokale controle

Draai vanuit backoffice met Node 24 de opdrachten uit TENANCY.md en de browsertest tests/backorders.browser.mjs. Gebruik voor SQL uitsluitend een lege lokale it_test_* database met de testrollen uit TENANCY.md. Voer tests/tenant-baseline.sql, de twee migraties van 20261221, de twee hierboven genoemde migraties en vervolgens tests/tenant-security.sql, tests/tenant-backorders.sql en tests/platform.sql elk apart met psql -X -v ON_ERROR_STOP=1 uit. De fixture simuleert Auth en Storage. Test de echte Supabase-koppeling apart.

De domeincontrole is een handmatige bevestiging. Laatste orderwijziging geeft activiteit aan en provideracceptatie zegt niets over aflevering. Auth-accountaanmaak en de database vormen geen enkele transactie. Controleer bij fouten de uitnodiging, herstel de koppeling via opnieuw proberen en controleer de audit voordat een nieuw account wordt gemaakt.
