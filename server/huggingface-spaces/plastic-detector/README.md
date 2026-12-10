---
title: Reefwatch Plastic Detector
emoji: ♻️
colorFrom: teal
colorTo: blue
sdk: gradio
sdk_version: 5.16.2
python_version: "3.10"
app_file: app.py
pinned: false
short_description: Experimental plastic object detection for Reefwatch
models:
  - TopKek/detr-resnet-50_plastic_in_river
---

# Reefwatch Plastic Detector

Experimental object detection using `TopKek/detr-resnet-50_plastic_in_river`.
The model returns labels, confidence scores, and image-pixel bounding boxes.

Its training domain is river imagery. Performance on underwater coral-reef
photographs has not been established; verify predictions before relying on them.
