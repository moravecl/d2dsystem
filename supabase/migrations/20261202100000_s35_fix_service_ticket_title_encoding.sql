-- S35: oprava rozbite diakritiky v nazvech servisnich tiketu z webovych formularu.
--
-- Edge funkce submit-inquiry byla nasazena pres schranku se spatnym kodovanim,
-- takze pevny text nazvu ("Formular: ..." s diakritikou) se do databaze zapisoval
-- jako "Formul" + 4 nesmyslne znaky + ":". Jmeno a e-mail z formulare jsou v poradku,
-- rozbity je jen tento pevny text (a nahradni text "Novy pozadavek").
--
-- Skript je cely v ASCII (znaky jsou zapsane pres U&'..' sekvence), aby ho slo
-- bezpecne vlozit do SQL editoru bez ohledu na kodovani schranky.
-- Je idempotentni: po oprave uz podmince WHERE nevyhovuje zadny radek.

UPDATE service_tickets
SET title = replace(
              replace(
                title,
                U&'Formul\221A\00B0\2248\00F4:',
                U&'Formul\00E1\0159:'
              ),
              U&'Nov\221A\03A9 po\2248\00E6adavek',
              U&'Nov\00FD po\017Eadavek'
            )
WHERE title LIKE U&'Formul\221A\00B0\2248\00F4:%';
