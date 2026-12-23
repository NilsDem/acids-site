---
title: Compositional audio representation learning
composer: Giovanni Bindi
date: 2022 to 2025
place: Sorbonne Université
category: thesis
links:
  thesis: https://theses.fr/2025SORUS692
  defense: https://medias.ircam.fr/en/media/60fc97b71efd7cdaeffd
---

This thesis explores the intersection of machine learning, deep generative models, and music composition. As machine learning recently revolutionized various fields, its application to creative domains like music presents both exciting opportunities and unique challenges. Our work centers on leveraging machine learning techniques, particularly deep probabilistic generative models, to analyze, understand, and ultimately generate musical audio data.

This thesis focuses on the concept of compositional learning and its relationship to out-of-distribution generalization, specifically in the context of music. Compositionality can be defined as the principle by which complex structures are formed from simpler, reusable components while preserving systematic relationships. Our primary objective is to provide an initial analysis of compositional learning as it applies to musical audio. Our framework is therefore divided in two sections, a decomposition and a recomposition phase.

In the decomposing phase, we employed a data-agnostic decomposition scheme designed to extract semantic and composable representations of instruments from complex polyphonic mixtures without requiring labeled data. Our framework utilizes the EnCodec model to map audio mixtures into a latent space, enabling the model to learn to distinguish and isolate different sound sources in an unsupervised manner. We also examined different recomposition operators, including summation, mean, minimum, and maximum. Results showed that addition and averaging provided superior reconstruction quality, whereas minimum and maximum were less effective.

In the recomposition phase, we introduced a modular generative framework that uses composable latent representations from the decomposing phase. This approach factorizes joint distributions of musical components into conditionally independent sub-models, simplifying the generative process. Our hierarchical prior modeling strategy includes: An unconditional diffusion model for drums, a conditional diffusion model for bass given the drums, a conditional diffusion model for piano given the bass. This hierarchical structure reduces model enhances flexibility by enabling partial guidance for accompaniment generation. This approach supports flexible accompaniment generation by independently generating and combining latent components. It also enables out-of-distribution generation, allowing for the recomposition of generative models trained on different subsets of musical elements, leading to novel and coherent musical arrangements.

Our findings demonstrate the effectiveness of compositional representation learning in advancing unsupervised source separation and flexible generative modeling for music. The proposed framework achieves competitive performance in source separation and introduces a scalable and modular approach to generative modeling. We hope that these contributions may be useful for future explorations in computational creativity and human-AI co-creativity, enhancing the understanding of systematic generalization in deep generative models. Therefore, we hope that this research will lead to more flexible and interpretable generative systems in music technology, offering new opportunities for music composition, arrangement, and production.
