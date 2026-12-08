// Owner approved 8 December 2026: vets and pharmacies, not vets alone. Some veterinary medicines are
// dispensed by pharmacies rather than by the practice itself (Italy, for example), so an owner looking
// for where to get a medicine needs both.
export function veterinaryCareUrl(location: string) {
  const query = `veterinarians veterinary clinics and pharmacies near ${location.trim()}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}
