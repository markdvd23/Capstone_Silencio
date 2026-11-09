# Silencio – Capstone 2 Evaluation Form: Statements for Review (DRAFT)

**Project Title:** SILENCIO: Wireless Sensor Conversational Noise Detection and Location Alert System for T.I.P. QC Library
**Members:** Nanoy, Joshua James S. · Ambong, Vincent Redd D. · Fernandez, Lance Cedrick M. · Hernandez, Mark David A.
**Course:** IT 400 – Capstone Project 2 · College of Computer Studies · T.I.P. Quezon City
**Section:** [ ? ]  **Date of Submission:** [ ? ]  **Adviser / Course Instructor:** [ Dr. Jasmin A. Caliwag? – confirm ]

**Scale (6-point):** 6 Strongly Agree · 5 Agree · 4 Somewhat Agree · 3 Somewhat Disagree · 2 Disagree · 1 Strongly Disagree

---

## Project description (top of both forms)

> Silencio is a wireless sensor noise monitoring and location alert system for the T.I.P. QC Library. Battery-powered table units, each with a MAX9814 sound sensor and an RGB LED indicator, send noise readings through an ESP32 zone coordinator to a local server, which confirms sustained conversation and alerts librarians on a web dashboard with the exact table location. Silencio never records audio or conversations; it measures only loudness levels.
>
> With this, we would like your cooperation by completing this survey form to help us evaluate the quality and assess the level of acceptability of the system to you as our target user.

*(Followed by the same DATA PRIVACY CONSENT paragraph as the samples, the directions, and the respondent block: Name (Optional), Age, Sex, Occupation/Position, Signature.)*

---

## FORM A – EVALUATION FORM FOR LIBRARY STAFF AND LIBRARIANS

### FUNCTIONAL SUITABILITY

**Functional Completeness**
1. Silencio includes all the features needed to monitor noise at the study tables: the Live Monitor, Floor Map, Alerts, and incident logging.
2. Silencio shows each table's noise status as quiet (green), moderate (yellow), or violation (red) on both the table LED and the dashboard.
3. Silencio notifies me of violations both on the dashboard and by email.
4. Silencio lets me acknowledge, resolve, or snooze each alert and record its outcome.

**Functional Correctness**
5. Silencio identifies the correct table where sustained conversation is happening.
6. The noise readings and status shown on the dashboard match the actual noise at the table.
7. Silencio does not raise alerts for brief sounds such as a dropped book or a moved chair.
8. The violation and incident logs record the correct table, time, and noise level.

**Functional Appropriateness**
9. Silencio helps me locate the source of noise without patrolling the whole library.
10. The table LED encourages students to lower their voices before staff need to approach them.
11. Escalating unaddressed alerts (flashing red LED and email) ensures that no violation is left unhandled.

### INTERACTION CAPABILITY

**Appropriateness Recognizability**
12. The purpose of Silencio, monitoring conversational noise and alerting staff to its location, is clear and understandable.
13. Silencio is an appropriate solution to the noise problems of the library's group study areas.
14. I am confident that Silencio measures only noise levels and does not record conversations.

**Learnability**
15. I learned to use the Silencio dashboard quickly, with little or no training.
16. The meaning of each LED color (green, yellow, red, flashing red, blue) is easy to learn.

**Operability**
17. I can acknowledge, resolve, or snooze an alert in a few simple steps.
18. Moving between the Live Monitor, Floor Map, and Alerts pages is straightforward.

**User Engagement**
19. The color-coded floor map is clear, consistent, and visually appealing.
20. The dashboard presents the important information without clutter.

**User Assistance**
21. Each alert gives enough information (table number, zone, and dB level) for me to act right away.
22. Silencio clearly marks tables that are offline or not reporting instead of showing them as quiet.
23. The labels and messages on the dashboard help me understand what to do next.

**Open-ended:** Overall, what improvements would you recommend to enhance Silencio and provide a better user experience and overall system effectiveness?

**THANK YOU ☺**

---

## FORM B – EVALUATION FORM FOR IT PROFESSIONALS

Part I is statements 1–23 above (Functional Suitability and Interaction Capability). Part II covers the technical characteristics:

### PERFORMANCE EFFICIENCY

**Time Behaviour**
24. The table LED turns yellow within a second when the table becomes louder than the room.
25. A sustained conversation is confirmed and shown on the dashboard within 30 seconds.
26. The dashboard updates live readings every few seconds without noticeable delay.

**Resource Utilization**
27. The dashboard and server run smoothly on a standard library workstation without slowing it down.
28. The table units run on battery power for a practical period before needing to be recharged.

**Capacity**
29. Silencio handles several active table units and zone coordinators at the same time without missed readings.
30. The database stores and retrieves large numbers of readings and logs without slowing down the dashboard.

### COMPATIBILITY

**Co-existence**
31. Silencio operates alongside the library's existing Wi-Fi network without interference, because only the zone coordinator joins the network.

**Interoperability**
32. The table units, zone coordinator, server, database, and dashboard exchange data correctly as one system.

### RELIABILITY

**Availability**
33. Silencio remains available throughout library operating hours.
34. The Devices page accurately shows which table units and zone coordinators are online.

**Fault Tolerance**
35. Silencio continues monitoring the other tables when one table unit goes offline.
36. Brief network interruptions do not cause false alerts or corrupted logs.

**Recoverability**
37. The table units and zone coordinator reconnect automatically after a power or network interruption.
38. Stored readings, alerts, and logs remain intact after the server restarts.

### SECURITY

**Confidentiality**
39. Only signed-in users can access the dashboard, and staff can see only their assigned building.
40. Silencio stores only noise levels, node IDs, timestamps, and violation status; no audio is recorded or stored.

**Integrity**
41. Only the administrator can change thresholds, devices, locations, and user accounts.

**Authenticity**
42. Hashed passwords, optional multi-factor authentication, and rate-limited sign-in protect user accounts.

**Accountability**
43. The administrative activity log records security events, such as suspicious sign-up attempts, for review.

### MAINTAINABILITY

**Modularity**
44. Silencio is built from separate components (table firmware, coordinator, backend, database, dashboard), so one part can be changed without affecting the others.

**Reusability**
45. The table unit design and backend modules can be reused for other noise-sensitive spaces such as exam rooms and laboratories.

**Modifiability**
46. Thresholds and alert sensitivity can be changed from the dashboard without reprogramming the devices.
47. The detection algorithms can be updated on the server without reflashing the table units.

### FLEXIBILITY

**Adaptability**
48. The dashboard works properly on Google Chrome, Microsoft Edge, and Mozilla Firefox.
49. Device network settings can be changed over a serial connection without installing new firmware.

**Scalability**
50. New table units can be registered and appear on the floor map without changing the existing configuration.
51. New buildings, floors, and zone coordinators can be added as the deployment grows.

**Installability**
52. Silencio can be installed on a different library workstation with minimal setup.

**Open-ended:** same question as Form A.

**THANK YOU ☺**

---

## FORM C – EVALUATION FORM FOR STUDENTS (LIBRARY USERS)

*Give this only to students who sat at a monitored table during the pilot test.*

### FUNCTIONAL SUITABILITY

**Functional Completeness**
1. The table LED shows whether my table is quiet (green), getting loud (yellow), or too loud (red).
2. The LED returns to green shortly after we stop talking.

**Functional Correctness**
3. The LED turned yellow or red only when my table was actually talking loudly.
4. Brief sounds, such as a dropped book or a moved chair, did not turn the LED red.

**Functional Appropriateness**
5. The LED helped me notice and lower my voice without a librarian having to approach us.
6. Silencio helps keep the group study area quiet.

### INTERACTION CAPABILITY

**Appropriateness Recognizability**
7. I understood what the Silencio table unit is for.

**Learnability**
8. The meaning of each LED color is easy to remember.

**Operability**
9. The table unit does not get in the way of studying because of its size or placement.

**User Engagement**
10. The LED is easy to see but not distracting.
11. The table unit looks neat and fits the library table.

### SECURITY

**Confidentiality**
12. I feel comfortable knowing that Silencio measures only loudness and does not record conversations.

**Open-ended:** same question as Form A.

**THANK YOU ☺**
