-- Enforce non-negative slot bookings that never exceed slot capacity
ALTER TABLE "Slot"
ADD CONSTRAINT "Slot_booked_bounds_check"
CHECK ("booked" >= 0 AND "booked" <= "capacity");
