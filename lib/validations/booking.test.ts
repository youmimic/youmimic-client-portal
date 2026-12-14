import { afterEach, describe, expect, it, vi } from "vitest";
import { bookingCities, createBookingSchema } from "@/lib/validations/booking";
import { formatLocationSummary } from "@/lib/booking-time";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// A Monday well past the 3-business-day notice, from a fixed "today".
const TODAY = new Date("2027-03-01T09:00:00");
const SHOOT_DAY = "2027-03-15";

function booking(location: Record<string, unknown>) {
  return {
    requestedDate: SHOOT_DAY,
    capturesCount: 1,
    timeStart: "09:00",
    timeEnd: "12:00",
    participants: [{ firstName: "Sam", contactNumber: "+1 604 555 0100" }],
    ...location,
  };
}

function cityErrors(location: Record<string, unknown>) {
  vi.useFakeTimers({ now: TODAY, toFake: ["Date"] });
  const result = createBookingSchema.safeParse(booking(location));
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
}

describe("booking cities per site", () => {
  it("Australia offers the capital cities and rejects Canadian ones", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "");
    expect(bookingCities()).toContain("sydney");
    expect(bookingCities()).not.toContain("vancouver");
    expect(cityErrors({ captureLocationType: "capital_city", capitalCity: "hobart" })).toEqual([]);
    expect(cityErrors({ captureLocationType: "capital_city", capitalCity: "vancouver" })).toEqual([
      "capitalCity: Please choose one of the listed cities",
    ]);
  });

  it("Canada offers Vancouver and Toronto only", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(bookingCities()).toEqual(["vancouver", "toronto"]);
    expect(cityErrors({ captureLocationType: "capital_city", capitalCity: "toronto" })).toEqual([]);
    expect(cityErrors({ captureLocationType: "capital_city", capitalCity: "sydney" })).toEqual([
      "capitalCity: Please choose one of the listed cities",
    ]);
    expect(cityErrors({ captureLocationType: "capital_city" })).toEqual([
      "capitalCity: Please choose a city",
    ]);
  });

  it("Canada's other-location errors use province and postal code wording", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(cityErrors({ captureLocationType: "regional_other" })).toEqual([
      "suburbOrTown: City / Town is required",
      "stateOrTerritory: Province is required",
      "postcode: Postal code is required",
    ]);
    expect(
      cityErrors({
        captureLocationType: "regional_other",
        suburbOrTown: "Kelowna",
        stateOrTerritory: "BC",
        postcode: "V1Y 6H2",
      }),
    ).toEqual([]);
  });

  it("shows Canadian cities by name", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKET", "CA");
    expect(formatLocationSummary({ captureLocationType: "capital_city", capitalCity: "vancouver" })).toBe("Vancouver");
    expect(formatLocationSummary({ captureLocationType: "capital_city", capitalCity: null })).toBe("City");
  });
});
