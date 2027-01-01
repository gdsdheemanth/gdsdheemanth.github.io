Object.assign(FIGS, {
iam_flow:{ t:"Authenticate, then authorise", cap:"Every access decision has the same shape: a credential proves an identity, and a separate policy decides whether that identity may do this action on this resource.",
  svg:S("iam1", 190, "Flow from principal and credential through authentication to an identity token and then authorisation against a resource",
    B(20, 50, 120, 60, "box", ["Principal", "person or service"]) +
    B(170, 50, 120, 60, "fill", ["Credential", "password, key, token"]) +
    B(320, 50, 120, 60, "sp", ["Authenticate", "who are you?"]) +
    B(470, 50, 120, 60, "ka", ["Authorise", "may you do this?"]) +
    B(620, 50, 120, 60, "okf", ["Resource", "data, API, table"]) +
    A("iam1", "M140 80 L168 80") + A("iam1", "M290 80 L318 80") + A("iam1", "M440 80 L468 80") + A("iam1", "M590 80 L618 80") +
    T(380, 40, "identity (session, JWT, ticket)", "sm", "middle") +
    T(380, 150, "Policy inputs: principal, action, resource, context (device, time)", "sm", "middle") +
    T(380, 172, "Failure to check the second step is authenticated but still broken", "sm", "middle")) },
iam_oauth:{ t:"Authorisation code flow with PKCE", cap:"The code travels through the browser, but only the client that holds the verifier can exchange it for tokens.",
  svg:S("iam2", 310, "Sequence of six steps between the user's browser, the client app, the authorisation server and the API",
    B(20, 10, 140, 44, "box", ["User and browser"]) + B(220, 10, 140, 44, "sp", ["Client app"]) +
    B(420, 10, 140, 44, "ka", ["Auth server"]) + B(600, 10, 140, 44, "okf", ["API"]) +
    A("iam2", "M90 92 L480 92") + T(285, 86, "1 authorise request + code challenge", "sm", "middle") +
    A("iam2", "M480 126 L90 126") + T(285, 120, "2 login and consent, redirect with one-time code", "sm", "middle") +
    A("iam2", "M90 160 L290 160") + T(190, 154, "3 code reaches client", "sm", "middle") +
    A("iam2", "M290 194 L480 194") + T(385, 188, "4 code + verifier", "sm", "middle") +
    A("iam2", "M480 228 L290 228") + T(385, 222, "5 access token", "sm", "middle") +
    A("iam2", "M290 262 L670 262") + T(480, 256, "6 Authorization: Bearer token", "sm", "middle") +
    T(380, 298, "The server hashes the verifier and compares it with the challenge from step 1", "sm", "middle")) },
iam_kerberos:{ t:"Kerberos in three steps", cap:"You log in once to the KDC for a TGT, trade it for a ticket per service, and each service checks its ticket with its own key.",
  svg:S("iam3", 270, "Client, key distribution centre and service with ticket exchanges",
    B(20, 110, 150, 60, "sp", ["Client", "your machine"]) + B(305, 20, 170, 60, "ka", ["KDC", "AS and TGS, port 88"]) +
    B(590, 110, 150, 60, "okf", ["Service", "file share, web app"]) +
    A("iam3", "M120 110 L310 70") + T(140, 84, "1 login", "sm") +
    A("iam3", "M320 82 L160 122") + T(250, 128, "TGT back", "sm") +
    A("iam3", "M170 140 L590 140") + T(380, 132, "3 present service ticket (sealed with the service key)", "sm", "middle") +
    T(380, 200, "2 Client shows TGT to the KDC and receives a service ticket", "sm", "middle") +
    T(380, 222, "The service decrypts the ticket itself and never calls the KDC", "sm", "middle") +
    T(380, 250, "Clocks must agree within a few minutes", "sm", "middle")) },
iam_gcp:{ t:"Google Cloud IAM: hierarchy and bindings", cap:"A role is a bundle of permissions bound to a principal on a resource; the binding is inherited by everything below it.",
  svg:S("iam4", 270, "Organisation, folder, project and dataset hierarchy, and a principal bound to a role which holds permissions",
    B(20, 30, 130, 50, "box", ["Organisation"]) + B(190, 30, 130, 50, "box", ["Folder"]) +
    B(360, 30, 130, 50, "box", ["Project"]) + B(530, 30, 130, 50, "box", ["Dataset or bucket"]) +
    A("iam4", "M150 55 L188 55") + A("iam4", "M320 55 L358 55") + A("iam4", "M490 55 L528 55") +
    T(340, 108, "Allow bindings inherit downward; only a deny policy can override", "sm", "middle") +
    B(20, 160, 150, 56, "sp", ["Principal", "group or service account"]) + B(240, 160, 150, 56, "ka", ["Role", "bigquery.dataViewer"]) +
    B(460, 160, 170, 56, "okf", ["Permissions", "bigquery.tables.getData"]) +
    A("iam4", "M170 188 L238 188") + A("iam4", "M390 188 L458 188") +
    T(340, 248, "A binding = role + principal, attached to a resource", "sm", "middle"))  },
});
