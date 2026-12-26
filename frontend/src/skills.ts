// Hard skills the job post scan knows. "Name=other spelling=..." and "~" marks an everyday word,
// which counts only when capitalised and used the way a tool's name is; "!" marks an acronym that is
// also a word, which counts only in exactly those capitals.
export const GROUPS: Record<string, string> = {
  Languages: "Python|Java|JavaScript=JS=ECMAScript|TypeScript=TS|C++|C#|~C|~Go=Golang|~Rust|~Ruby|PHP|~Swift|Kotlin|Scala|~R|MATLAB|Perl|~Julia|Haskell|" +
    "Elixir|Erlang|Clojure|F#|Objective-C|~Dart|Lua|~Groovy|COBOL|Fortran|~Assembly|VBA|~Apex|Solidity|SQL|NoSQL|PL/SQL|T-SQL|HTML=HTML5|CSS=CSS3|" +
    "~Sass=SCSS|XML|YAML|JSON|Bash|PowerShell|Shell Scripting=shell script|Verilog|VHDL|SystemVerilog|~Zig|OCaml|LaTeX",
  "Frameworks and libraries": "~React=React.js=ReactJS|Angular=AngularJS|Vue=Vue.js=VueJS|Svelte|Next.js=NextJS|Nuxt|~Remix|~Astro|jQuery|Redux|Tailwind=Tailwind CSS|" +
    "~Bootstrap|Material UI=MUI|Webpack|Vite|Babel|Node.js=NodeJS=~Node|~Express=Express.js|NestJS|Django|~Flask|FastAPI|~Spring|Spring Boot|Hibernate|.NET=dotnet|" +
    "ASP.NET|Entity Framework|Ruby on Rails=~Rails|Laravel|Symfony|GraphQL|!REST=RESTful=REST API=RESTful API|gRPC|WebSocket|!SOAP|React Native|Flutter|SwiftUI|" +
    "UIKit|Jetpack Compose|Android|iOS|Xamarin|~Ionic|~Electron|Tauri|~Unity|Unreal Engine=~Unreal|Godot|OpenGL|Vulkan|DirectX|CUDA|Qt|TensorFlow|PyTorch|" +
    "Keras|scikit-learn=sklearn|pandas|NumPy|SciPy|Matplotlib|Seaborn|OpenCV|Hugging Face=HuggingFace|LangChain|LlamaIndex|XGBoost|spaCy|NLTK|JUnit|pytest|" +
    "~Jest|~Mocha|~Cypress|Playwright|Selenium|Vitest|RSpec|TestNG|Mockito|Celery|RxJS|Pydantic|SQLAlchemy|~Prisma|Sequelize",
  "Data and databases": "PostgreSQL=Postgres|MySQL|SQLite|MariaDB|Oracle Database=Oracle DB|SQL Server=MSSQL|MongoDB=Mongo|Redis|Cassandra|DynamoDB|" +
    "Firebase|Firestore|Supabase|Elasticsearch=Elastic Search|OpenSearch|Neo4j|CouchDB|InfluxDB|ClickHouse|Snowflake|BigQuery|Redshift|Databricks|~Spark=Apache Spark=PySpark|" +
    "Hadoop|~Hive|Kafka|RabbitMQ|SQS|Pub/Sub|~Airflow|dbt|Fivetran|Flink|ETL=ELT|Data Warehousing=data warehouse|Data Modeling|Data Pipelines=data pipeline|" +
    "Data Analysis=data analytics|Data Visualization|Tableau|Power BI=PowerBI|Looker|Qlik|~Excel=Microsoft Excel|Pivot Tables|!SAS|SPSS|Stata|Pinecone|Weaviate|FAISS",
  "Cloud and DevOps": "AWS=Amazon Web Services|GCP=Google Cloud=Google Cloud Platform|Azure=Microsoft Azure|EC2|S3|~Lambda=AWS Lambda|ECS|EKS|RDS|CloudFormation|" +
    "CloudWatch|!IAM|Heroku|Vercel|Netlify|Cloudflare|DigitalOcean|Docker|Kubernetes=K8s|~Helm|Terraform|Pulumi|Ansible|~Chef|~Puppet|Jenkins|" +
    "GitHub Actions|GitLab CI|CircleCI|TravisCI=Travis CI|CI/CD=continuous integration=continuous delivery=continuous deployment|Argo CD=ArgoCD|Prometheus|" +
    "Grafana|Datadog|Splunk|New Relic|~Sentry|OpenTelemetry|!ELK|Nginx|~Apache|Linux|Unix|Windows Server|Serverless|Microservices=microservice|" +
    "Infrastructure as Code=IaC|Load Balancing|~Networking|TCP/IP|!DNS|HTTP|OAuth|!SSO|SAML|JWT|Active Directory|VMware",
  "Tools": "Git|GitHub|GitLab|Bitbucket|SVN|Jira|Confluence|Postman|Swagger=OpenAPI|Figma|~Sketch|Adobe XD|Photoshop|Illustrator|InDesign|Premiere Pro|After Effects|" +
    "AutoCAD|SolidWorks|Revit|Fusion 360|ANSYS|LabVIEW|Simulink|KiCad|Altium|Salesforce|HubSpot|!SAP|ServiceNow|~Workday|NetSuite|QuickBooks|Zendesk|" +
    "Google Analytics|WordPress|Shopify|Microsoft Office|PowerPoint|VS Code|IntelliJ|Xcode|Android Studio|Jupyter|Maven|Gradle|npm|~Yarn|CMake|~Make=GNU Make|Vim",
  "Methods and areas": "Machine Learning=!ML|Deep Learning|Artificial Intelligence=!AI|Natural Language Processing=NLP|Computer Vision|LLM=LLMs=large language models|" +
    "Generative AI=GenAI|!RAG=retrieval augmented generation|Prompt Engineering|Reinforcement Learning|MLOps|Statistics|Regression|A/B Testing|Time Series|" +
    "Data Structures|Algorithms|Object-Oriented Programming=OOP=object oriented design|Functional Programming|Design Patterns|Distributed Systems|System Design|" +
    "Operating Systems|Computer Architecture|Embedded Systems|Firmware|FPGA|RTOS|Microcontrollers|PCB Design|Signal Processing|Control Systems|Robotics|!ROS|" +
    "Cybersecurity=information security|Penetration Testing|Cryptography|SIEM|Unit Testing=unit tests|Integration Testing|Test Automation=automated testing|!TDD=test driven development|" +
    "!QA=quality assurance|Debugging|Code Review|Version Control|Agile|Scrum|Kanban|DevOps|!SRE=site reliability|Observability|Accessibility=WCAG|!SEO|!UX=user experience|!UI=user interface|" +
    "Wireframing|Prototyping|Responsive Design|Frontend=front end|Backend=back end|Full Stack=fullstack|API Design|Web Development|Mobile Development|Game Development|" +
    "Financial Modeling|Forecasting|Bookkeeping|GAAP|Six Sigma|!CAD|!GIS|HIPAA|EMR=EHR=electronic health records=electronic medical records|!BLS|ACLS|!CPR|Phlebotomy|Triage",
};
