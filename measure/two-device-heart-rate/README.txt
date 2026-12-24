# Heart rate between two recordings of one activity

Measures whether one recording's heart rate can be laid on another's by the
wall clock alone, over the activities an athlete recorded on two devices.

1. `python3 pairs.py <.env> <data>` fetches the activity list and, for every
   two activities whose spans overlap, the served series and the upload.
2. `python3 coverage.py <.env> <data> [sample]` samples the library for the
   share of samples that carry a heart rate.
3. `python3 measure.py <data>` prints the start differences, the coverage, the
   heart rate error on the clock and at the best lag, and the clock error a
   shared speed series shows.

The data directory holds an athlete's rides: keep it out of the repository.
