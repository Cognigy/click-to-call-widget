import { http, HttpResponse } from "msw";
// Credential-free fixture; copy it to the git-ignored mock.json to point at a real endpoint.
import mockData from "./mock.example.json";

// Shaped like a compact JWS so SipClient sends it; nothing verifies it locally.
export const MOCK_CALL_TICKET =
	"eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.bW9jay1zaWduYXR1cmU";

export const handlers = [
	// A handshake with ?userId= comes from useSip before a runtime call; like
	// service-endpoint, answer it with a call ticket for that user.
	http.get("/:token", ({ request }) => {
		const userId = new URL(request.url).searchParams.get("userId");
		if (!userId) return HttpResponse.json(mockData);
		return HttpResponse.json({
			...mockData,
			endpointSettings: {
				...mockData.endpointSettings,
				sipConnectivityInfo: {
					...mockData.endpointSettings.sipConnectivityInfo,
					callTicket: MOCK_CALL_TICKET,
					userId,
				},
			},
		});
	}),
];
