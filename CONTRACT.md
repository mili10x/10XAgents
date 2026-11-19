# 10XAgents 0.4 access center

The WPF host owns the Windows Credential Manager integration and launches the bundled Node runtime on a private loopback port. The runtime serves site access, API vault management and the registered project catalog. The same stdio MCP entry point serves existing harness clients. Credentials are consumed inside the Windows host.

HTTP requires the exact loopback host and private session cookie. POST also requires the same origin. Static files and actions are allowlisted. The host supports only site and API-vault bridge messages and local file/folder pickers. Chat, group chat, model completion, scheduling and agent dispatch have no public route or startup service.

The project registry imports visible legacy project records once, explicitly selects metadata fields, preserves identifiers and writes atomically under the private data root. Credential references are scoped to a registered site. MCP project reads provide saved metadata. The host retains its legacy data files, credentials and stored account profiles.

The adapter authenticates a unique live host and verifies the Windows process identity. Only the immutable launch record for a single live candidate permits session reuse. Host ambiguity fails closed. Tool results are obtained afresh. Mutations require the existing operation confirmations, and a request with an uncertain result is never replayed automatically.
