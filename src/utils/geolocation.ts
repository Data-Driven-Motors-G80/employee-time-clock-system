export interface LocationResult {
  address: string;
  lat: number | null;
  lng: number | null;
  error?: string;
}

/**
 * Captures device GPS coordinates and reverse geocodes to a human-readable street address.
 */
export async function getDeviceLocation(): Promise<LocationResult> {
  if (typeof window === "undefined" || !("geolocation" in navigator)) {
    return {
      address: "GPS Not Available",
      lat: null,
      lng: null,
      error: "Geolocation is not supported by this browser.",
    };
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;

        try {
          // Attempt reverse geocoding via OpenStreetMap Nominatim
          const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
            {
              headers: {
                "Accept-Language": "en",
              },
            }
          );

          if (response.ok) {
            const data = await response.json();
            const addr = data.address;
            if (addr) {
              const road = addr.road || addr.pedestrian || addr.suburb || "";
              const houseNumber = addr.house_number || "";
              const city = addr.city || addr.town || addr.village || addr.county || "";
              const state = addr.state || "";
              const postcode = addr.postcode || "";

              const streetPart = [houseNumber, road].filter(Boolean).join(" ");
              const cityPart = [city, state].filter(Boolean).join(", ");
              const fullAddress = [streetPart, cityPart, postcode].filter(Boolean).join(" ");

              if (fullAddress.trim().length > 0) {
                resolve({
                  address: fullAddress,
                  lat,
                  lng,
                });
                return;
              }
            }
          }
        } catch (err) {
          console.warn("Reverse geocoding error:", err);
        }

        // Fallback to formatted lat/lng coordinates if address lookup fails
        resolve({
          address: `📍 Lat: ${lat.toFixed(4)}, Lng: ${lng.toFixed(4)}`,
          lat,
          lng,
        });
      },
      (error) => {
        let errorMsg = "Unable to retrieve location.";
        if (error.code === error.PERMISSION_DENIED) {
          errorMsg = "Location permission denied. Please allow location access to clock in remotely.";
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          errorMsg = "Location information is unavailable.";
        } else if (error.code === error.TIMEOUT) {
          errorMsg = "Location request timed out.";
        }
        resolve({
          address: "Location Permission Required",
          lat: null,
          lng: null,
          error: errorMsg,
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 8000,
        maximumAge: 0,
      }
    );
  });
}
