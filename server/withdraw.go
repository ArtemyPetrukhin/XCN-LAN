package main

// withdraw runs under s.mu, serialized with approve and claim. Return the
// same result for an expired, already redeemed or previously cancelled key.
// In particular a six-character display code is never a capability.
func (s *Server) withdraw(key string) D {
	if q := s.pending[key]; q != nil {
		delete(s.pending, key)
		if q.Status == "" {
			s.notifyChanges(audience{q.Target: true})
		}
	}
	return D{"ok": true}
}
